import { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Modal,
  Pressable,
  ScrollView,
  Share,
  Text,
  TextInput,
  View,
} from 'react-native';
import { strings } from '../i18n';
import { api, ApiError } from '../lib/api';
import { confirm } from '../lib/confirm';
import { API_URL } from '../lib/env';
import { pickPhoto } from '../lib/photo';
import { Button } from './Button';
import { colors, s } from './theme';
import { Icon } from './ui';

export interface ReviewPhoto {
  id: string;
  status: 'visible' | 'held' | 'rejected';
  url: string;
  thumb_url: string;
}
export interface Review {
  id: string;
  rating: number;
  title: string | null;
  body: string | null;
  author: string;
  is_mine: boolean;
  reported_by_me: boolean;
  status: 'published' | 'hidden' | 'removed';
  created_at: string;
  updated_at: string;
  photos: ReviewPhoto[];
}
export interface ProductReviews {
  summary: { average: number | null; count: number; distribution: Record<string, number> };
  can_review: boolean;
  mine: Review | null;
  reviews: Review[];
  settings: { max_photos: number; max_length: number };
  product: { brand: string | null; name: string; category_id: string } | null;
  public_url: string | null;
  shown_as: string;
}

const r = strings.reviews;

/** Five stars: shown, or tapped to choose a rating. */
export function Stars({
  value,
  size = 18,
  onChange,
}: {
  value: number;
  size?: number;
  onChange?(n: number): void;
}) {
  return (
    <View
      style={{ flexDirection: 'row', gap: onChange ? 6 : 2 }}
      accessible={!onChange}
      accessibilityLabel={r.stars.replace('{n}', String(Math.round(value * 10) / 10))}
    >
      {[1, 2, 3, 4, 5].map((n) => {
        const name = value >= n ? 'star' : value >= n - 0.5 ? 'star-half' : 'star-outline';
        const star = <Icon name={name} size={size} color="#e8a400" />;
        return onChange ? (
          <Pressable
            key={n}
            accessibilityRole="button"
            accessibilityLabel={r.stars.replace('{n}', String(n))}
            accessibilityState={{ selected: value === n }}
            onPress={() => onChange(n)}
            hitSlop={6}
          >
            {star}
          </Pressable>
        ) : (
          <View key={n}>{star}</View>
        );
      })}
    </View>
  );
}

/** Average, number of reviews and a bar for each star. */
function Summary({ data }: { data: ProductReviews }) {
  const { average, count, distribution } = data.summary;
  const max = Math.max(1, ...Object.values(distribution));
  return (
    <View style={[s.card, { flexDirection: 'row', gap: 18, alignItems: 'center' }]}>
      <View style={{ alignItems: 'center', gap: 4, minWidth: 92 }}>
        <Text style={{ fontSize: 40, fontWeight: '700', color: colors.fg }}>
          {average == null ? '–' : average.toFixed(1)}
        </Text>
        <Stars value={average ?? 0} size={16} />
        <Text style={s.muted}>{count === 1 ? r.one : r.count.replace('{count}', String(count))}</Text>
      </View>
      <View style={{ flex: 1, gap: 5 }}>
        {[5, 4, 3, 2, 1].map((n) => (
          <View key={n} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Text style={[s.muted, { width: 10, fontSize: 12 }]}>{n}</Text>
            <View
              style={{ flex: 1, height: 8, borderRadius: 4, backgroundColor: '#eef0f3', overflow: 'hidden' }}
            >
              <View
                style={{
                  width: `${((distribution[String(n)] ?? 0) / max) * 100}%`,
                  height: 8,
                  backgroundColor: '#e8a400',
                }}
              />
            </View>
          </View>
        ))}
      </View>
    </View>
  );
}

function PhotoStrip({ photos, onOpen }: { photos: ReviewPhoto[]; onOpen(p: ReviewPhoto): void }) {
  if (!photos.length) return null;
  return (
    <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
      {photos.map((p) => (
        <Pressable
          key={p.id}
          accessibilityRole="imagebutton"
          accessibilityLabel={p.status === 'held' ? r.held : 'Photo'}
          onPress={() => onOpen(p)}
        >
          <Image
            source={{ uri: API_URL + p.thumb_url }}
            style={{ width: 84, height: 84, borderRadius: 10, backgroundColor: '#eef0f3' }}
          />
          {p.status === 'held' && (
            <View
              style={{
                position: 'absolute',
                left: 4,
                bottom: 4,
                right: 4,
                borderRadius: 6,
                backgroundColor: 'rgba(16,24,40,0.7)',
                paddingVertical: 2,
              }}
            >
              <Text style={{ color: '#fff', fontSize: 10, textAlign: 'center' }}>{r.held}</Text>
            </View>
          )}
        </Pressable>
      ))}
    </View>
  );
}

function ReviewCard({
  review,
  onOpen,
  onReport,
}: {
  review: Review;
  onOpen(p: ReviewPhoto): void;
  onReport?(): void;
}) {
  const edited = review.updated_at.slice(0, 10) !== review.created_at.slice(0, 10);
  return (
    <View style={[s.card, { gap: 8 }]}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <View
          style={{
            width: 34,
            height: 34,
            borderRadius: 17,
            backgroundColor: colors.accentSoft,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Text style={{ color: colors.accent, fontWeight: '700' }}>{review.author.slice(0, 1)}</Text>
        </View>
        <View style={{ flex: 1 }}>
          <Text style={[s.text, { fontWeight: '600' }]}>{review.author}</Text>
          <Text style={[s.muted, { fontSize: 12 }]}>
            {new Date(review.updated_at).toLocaleDateString()}
            {edited ? ` · ${r.edited}` : ''}
          </Text>
        </View>
        <Stars value={review.rating} size={15} />
      </View>
      {review.title && <Text style={[s.text, { fontWeight: '700' }]}>{review.title}</Text>}
      {review.body && <Text style={s.text}>{review.body}</Text>}
      <PhotoStrip photos={review.photos} onOpen={onOpen} />
      {review.status === 'hidden' && <Text style={s.note}>{r.hidden}</Text>}
      {onReport && !review.reported_by_me && (
        <Pressable
          accessibilityRole="button"
          onPress={onReport}
          style={{ flexDirection: 'row', gap: 4, alignItems: 'center', alignSelf: 'flex-end' }}
          hitSlop={8}
        >
          <Icon name="flag-outline" size={14} color={colors.muted} />
          <Text style={[s.muted, { fontSize: 13 }]}>{r.report}</Text>
        </Pressable>
      )}
    </View>
  );
}

/** Write or change the person's review: stars, words and up to the allowed number of photos. */
function Editor({
  productId,
  data,
  onClose,
  onSaved,
}: {
  productId: string;
  data: ProductReviews;
  onClose(): void;
  onSaved(d: ProductReviews): void;
}) {
  const mine = data.mine;
  const [rating, setRating] = useState(mine?.rating ?? 0);
  const [title, setTitle] = useState(mine?.title ?? '');
  const [body, setBody] = useState(mine?.body ?? '');
  const [kept, setKept] = useState<ReviewPhoto[]>(mine?.photos ?? []);
  const [added, setAdded] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const max = data.settings.max_photos;
  const room = max - kept.length - added.length;
  const preview = (b64: string) => (b64.startsWith('data:') ? b64 : `data:image/jpeg;base64,${b64}`);

  const add = async (source: 'camera' | 'library') => {
    try {
      const p = await pickPhoto(source, { crop: false });
      if (p) setAdded((a) => [...a, p]);
    } catch {
      setError(strings.errors.generic);
    }
  };
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const d = await api<ProductReviews>('PUT', `/v1/products/${productId}/reviews/mine`, {
        rating,
        title: title.trim() || null,
        body: body.trim() || null,
        keep_photo_ids: kept.map((p) => p.id),
        photos: added,
      });
      onSaved(d);
    } catch (e) {
      const details = e instanceof ApiError ? (e.details as { errors?: { message: string }[] }) : undefined;
      setError(details?.errors?.[0]?.message ?? (e instanceof Error ? e.message : strings.errors.generic));
    } finally {
      setBusy(false);
    }
  };
  const thumb = { width: 76, height: 76, borderRadius: 10, backgroundColor: '#eef0f3' } as const;
  const removeBadge = (onPress: () => void) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Remove photo"
      onPress={onPress}
      hitSlop={8}
      style={{
        position: 'absolute',
        top: -6,
        right: -6,
        backgroundColor: colors.surface,
        borderRadius: 12,
      }}
    >
      <Icon name="close-circle" size={24} color={colors.danger} />
    </Pressable>
  );

  return (
    <Modal animationType="slide" transparent onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: 'rgba(16,24,40,0.4)', justifyContent: 'flex-end' }}>
        <View
          style={{
            backgroundColor: colors.bg,
            borderTopLeftRadius: 20,
            borderTopRightRadius: 20,
            maxHeight: '92%',
            width: '100%',
            maxWidth: 760,
            alignSelf: 'center',
          }}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', padding: 16, paddingBottom: 4 }}>
            <Text style={[s.h2, { marginTop: 0, flex: 1 }]}>{mine ? r.edit : r.write}</Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={r.cancel}
              onPress={onClose}
              hitSlop={10}
            >
              <Icon name="close" size={26} color={colors.muted} />
            </Pressable>
          </View>
          <ScrollView contentContainerStyle={{ padding: 16, gap: 12 }} keyboardShouldPersistTaps="handled">
            <View style={{ alignItems: 'center', gap: 6 }}>
              <Stars value={rating} size={36} onChange={setRating} />
              <Text style={s.muted}>{rating ? r.stars.replace('{n}', String(rating)) : r.tapStars}</Text>
            </View>
            <Text style={s.muted}>{r.title}</Text>
            <TextInput
              style={s.input}
              value={title}
              onChangeText={setTitle}
              placeholder={r.titlePlaceholder}
              maxLength={120}
            />
            <Text style={s.muted}>{r.body}</Text>
            <TextInput
              style={[s.input, { minHeight: 110, textAlignVertical: 'top' }]}
              value={body}
              onChangeText={setBody}
              placeholder={r.bodyPlaceholder}
              multiline
              maxLength={data.settings.max_length}
            />
            <Text style={s.muted}>{r.photos.replace('{max}', String(max))}</Text>
            <View style={{ flexDirection: 'row', gap: 12, flexWrap: 'wrap', paddingTop: 6 }}>
              {kept.map((p) => (
                <View key={p.id}>
                  <Image source={{ uri: API_URL + p.thumb_url }} style={thumb} />
                  {removeBadge(() => setKept((k) => k.filter((x) => x.id !== p.id)))}
                </View>
              ))}
              {added.map((b, i) => (
                <View key={i}>
                  <Image source={{ uri: preview(b) }} style={thumb} />
                  {removeBadge(() => setAdded((a) => a.filter((_, j) => j !== i)))}
                </View>
              ))}
              {room > 0 && (
                <>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={r.camera}
                    onPress={() => void add('camera')}
                    style={[
                      thumb,
                      {
                        alignItems: 'center',
                        justifyContent: 'center',
                        borderWidth: 1,
                        borderColor: colors.line,
                        borderStyle: 'dashed',
                      },
                    ]}
                  >
                    <Icon name="camera-outline" size={26} color={colors.accent} />
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={r.addPhoto}
                    onPress={() => void add('library')}
                    style={[
                      thumb,
                      {
                        alignItems: 'center',
                        justifyContent: 'center',
                        borderWidth: 1,
                        borderColor: colors.line,
                        borderStyle: 'dashed',
                      },
                    ]}
                  >
                    <Icon name="images-outline" size={26} color={colors.accent} />
                  </Pressable>
                </>
              )}
            </View>
            <View style={[s.note, { flexDirection: 'row', gap: 8, alignItems: 'flex-start' }]}>
              <Icon name="globe-outline" size={18} color={colors.accent} />
              <Text style={[s.text, { flex: 1, fontSize: 14 }]}>
                {r.publicNotice.replace('{name}', data.shown_as)}
              </Text>
            </View>
            <Text style={[s.muted, { fontSize: 13 }]}>{r.rules}</Text>
            {error && <Text style={s.error}>{error}</Text>}
            <Button
              title={busy ? r.saving : r.save}
              icon="send-outline"
              disabled={!rating}
              busy={busy}
              onPress={() => void save()}
            />
            {mine && (
              <Button
                kind="danger"
                icon="trash-outline"
                title={r.remove}
                onPress={async () => {
                  if (!(await confirm(r.removeAsk, undefined, r.remove, r.cancel))) return;
                  onSaved(await api<ProductReviews>('DELETE', `/v1/products/${productId}/reviews/mine`));
                }}
              />
            )}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

/** The Reviews section of a product page. */
export function ProductReviewsSection({
  productId,
  onSummary,
}: {
  productId: string;
  onSummary?(s: ProductReviews['summary']): void;
}) {
  const [data, setData] = useState<ProductReviews | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [photo, setPhoto] = useState<ReviewPhoto | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const load = useCallback(async () => {
    try {
      const d = await api<ProductReviews>('GET', `/v1/products/${productId}/reviews`);
      setData(d);
      onSummary?.(d.summary);
    } catch (e) {
      setError(e instanceof Error ? e.message : strings.errors.generic);
    }
  }, [productId, onSummary]);
  useEffect(() => {
    void load();
  }, [load]);

  if (!data)
    return error ? <Text style={s.error}>{error}</Text> : <ActivityIndicator color={colors.accent} />;
  const report = async (review: Review) => {
    const reasons = Object.keys(r.reportReasons);
    // A simple confirm on every platform; the reason defaults to "offensive".
    if (!(await confirm(r.reportAsk, review.title ?? review.body?.slice(0, 80), r.report, r.cancel))) return;
    await api('POST', `/v1/reviews/${review.id}/report`, { reason: reasons[0] });
    setNote(r.reported);
    void load();
  };

  return (
    <View style={{ gap: 12 }}>
      <Summary data={data} />
      {data.public_url && (
        <Pressable
          accessibilityRole="button"
          onPress={() => void Share.share({ message: data.public_url!, url: data.public_url! })}
          style={{ flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-end' }}
          hitSlop={8}
        >
          <Icon name="share-outline" size={18} color={colors.accent} />
          <Text style={{ color: colors.accent, fontWeight: '600' }}>{r.share}</Text>
        </Pressable>
      )}
      {data.mine ? (
        <View style={{ gap: 8 }}>
          <Text style={s.section}>{r.mine}</Text>
          <ReviewCard review={data.mine} onOpen={setPhoto} />
          {data.mine.photos.some((p) => p.status === 'held') && <Text style={s.muted}>{r.heldHelp}</Text>}
          <Button kind="secondary" icon="create-outline" title={r.edit} onPress={() => setEditing(true)} />
        </View>
      ) : data.can_review ? (
        <Button icon="star-outline" title={r.write} onPress={() => setEditing(true)} />
      ) : (
        <Text style={s.muted}>{r.ownersOnly}</Text>
      )}
      {note && <Text style={s.ok}>{note}</Text>}
      {data.reviews.length === 0 && !data.mine && (
        <Text style={s.muted}>
          {r.none} {data.can_review ? r.first : ''}
        </Text>
      )}
      {data.reviews.map((rev) => (
        <ReviewCard key={rev.id} review={rev} onOpen={setPhoto} onReport={() => void report(rev)} />
      ))}
      {editing && (
        <Editor
          productId={productId}
          data={data}
          onClose={() => setEditing(false)}
          onSaved={(d) => {
            setData(d);
            onSummary?.(d.summary);
            setEditing(false);
          }}
        />
      )}
      {photo && (
        <Modal transparent animationType="fade" onRequestClose={() => setPhoto(null)}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={r.cancel}
            onPress={() => setPhoto(null)}
            style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.92)', padding: 16 }}
          >
            <Image source={{ uri: API_URL + photo.url }} style={{ flex: 1 }} resizeMode="contain" />
          </Pressable>
        </Modal>
      )}
    </View>
  );
}
