import { useCallback, useEffect, useState } from 'react';
import {
  Image,
  Modal,
  Pressable,
  ScrollView,
  Text,
  useWindowDimensions,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { strings } from '../i18n';
import { api, ApiError } from '../lib/api';
import { API_URL } from '../lib/env';
import { confirm } from '../lib/confirm';
import { pickPhoto } from '../lib/photo';
import { Button } from './Button';
import { colors, s } from './theme';

export interface ItemPhoto {
  id: string;
  media_id: string;
  kind: 'product' | 'receipt';
  url: string;
  thumb_url: string;
}

/** Swipe through photos; the dots show where you are. Tap a photo to see it full screen. */
function Carousel({ photos, onOpen }: { photos: ItemPhoto[]; onOpen(p: ItemPhoto): void }) {
  const { width: screen } = useWindowDimensions();
  const width = Math.min(screen, 640) - 40;
  const [index, setIndex] = useState(0);
  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) =>
    setIndex(Math.round(e.nativeEvent.contentOffset.x / width));
  return (
    <View style={{ gap: 6 }}>
      <ScrollView
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        onMomentumScrollEnd={onScroll}
        onScroll={onScroll}
        scrollEventThrottle={64}
        style={{ width, borderRadius: 8 }}
      >
        {photos.map((p, i) => (
          <Pressable
            key={p.id}
            onPress={() => onOpen(p)}
            accessibilityRole="imagebutton"
            accessibilityLabel={strings.itemPhotos.photoN
              .replace('{n}', String(i + 1))
              .replace('{of}', String(photos.length))}
          >
            <Image
              source={{ uri: API_URL + p.url }}
              style={{ width, height: width * 0.75, backgroundColor: colors.chip }}
              resizeMode="contain"
            />
          </Pressable>
        ))}
      </ScrollView>
      {photos.length > 1 && (
        <View style={{ flexDirection: 'row', justifyContent: 'center', gap: 6 }}>
          {photos.map((p, i) => (
            <View
              key={p.id}
              style={{
                width: 8,
                height: 8,
                borderRadius: 4,
                backgroundColor: i === index ? colors.accent : colors.line,
              }}
            />
          ))}
        </View>
      )}
    </View>
  );
}

/**
 * The item's private photos: product photos in a carousel, and kept receipts. Only the person who
 * added them can see them; links to the files expire, so they are fetched each time.
 */
export function ItemPhotos({ itemId, editable }: { itemId: string; editable: boolean }) {
  const [photos, setPhotos] = useState<ItemPhoto[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [full, setFull] = useState<ItemPhoto | null>(null);
  const load = useCallback(async () => {
    try {
      setPhotos((await api<{ data: ItemPhoto[] }>('GET', `/v1/items/${itemId}/photos`)).data);
    } catch {
      setPhotos([]);
    }
  }, [itemId]);
  useEffect(() => {
    void load();
  }, [load]);

  const add = async (kind: 'product' | 'receipt', source: 'camera' | 'library') => {
    let image: string | null;
    try {
      image = await pickPhoto(source, { crop: false });
    } catch {
      setError(strings.photo.denied);
      return;
    }
    if (!image) return;
    setBusy(true);
    setError(null);
    try {
      await api('POST', `/v1/items/${itemId}/photos`, { image, kind });
      await load();
    } catch (e) {
      setError(e instanceof ApiError || e instanceof Error ? e.message : strings.errors.generic);
    } finally {
      setBusy(false);
    }
  };
  const [choosing, setChoosing] = useState<'product' | 'receipt' | null>(null);
  const remove = async (p: ItemPhoto) => {
    const title = p.kind === 'receipt' ? strings.itemPhotos.removeReceipt : strings.itemPhotos.remove;
    if (!(await confirm(title, undefined, strings.item.delete, strings.item.cancel))) return;
    setFull(null);
    try {
      await api('DELETE', `/v1/items/${itemId}/photos/${p.id}`);
    } finally {
      await load();
    }
  };

  const product = photos.filter((p) => p.kind === 'product');
  const receipts = photos.filter((p) => p.kind === 'receipt');
  return (
    <View style={{ gap: 8 }}>
      {product.length > 0 && <Carousel photos={product} onOpen={setFull} />}
      {editable && !choosing && (
        <View style={s.row}>
          <Button
            kind="secondary"
            title={strings.itemPhotos.add}
            disabled={busy}
            onPress={() => setChoosing('product')}
          />
          {receipts.length === 0 && (
            <Button
              kind="secondary"
              title={strings.itemPhotos.addReceipt}
              disabled={busy}
              onPress={() => setChoosing('receipt')}
            />
          )}
        </View>
      )}
      {editable && choosing && (
        <View style={s.row}>
          {(['camera', 'library'] as const).map((source) => (
            <Button
              key={source}
              title={strings.photo[source]}
              onPress={() => {
                setChoosing(null);
                void add(choosing, source);
              }}
            />
          ))}
          <Button kind="secondary" title={strings.item.cancel} onPress={() => setChoosing(null)} />
        </View>
      )}
      {busy && <Text style={s.muted}>{strings.itemPhotos.saving}</Text>}
      {error && <Text style={s.error}>{error}</Text>}
      {(product.length > 0 || receipts.length > 0) && (
        <Text style={s.muted}>{strings.itemPhotos.private}</Text>
      )}
      {receipts.length > 0 && (
        <>
          <Text style={s.h2}>{strings.itemPhotos.receipt}</Text>
          <View style={s.row}>
            {receipts.map((p) => (
              <Pressable
                key={p.id}
                onPress={() => setFull(p)}
                accessibilityRole="imagebutton"
                accessibilityLabel={strings.itemPhotos.receipt}
              >
                <Image
                  source={{ uri: API_URL + p.thumb_url }}
                  style={{ width: 96, height: 128, borderRadius: 6, backgroundColor: colors.chip }}
                  resizeMode="contain"
                />
              </Pressable>
            ))}
          </View>
        </>
      )}
      <Modal visible={!!full} animationType="fade" onRequestClose={() => setFull(null)}>
        {full && (
          <View style={{ flex: 1, backgroundColor: '#000', paddingTop: 40, paddingBottom: 20, gap: 12 }}>
            <Image source={{ uri: API_URL + full.url }} style={{ flex: 1 }} resizeMode="contain" />
            <View style={[s.row, { justifyContent: 'center' }]}>
              <Button kind="secondary" title={strings.itemPhotos.close} onPress={() => setFull(null)} />
              {editable && (
                <Button
                  kind="secondary"
                  title={
                    full.kind === 'receipt' ? strings.itemPhotos.removeReceipt : strings.itemPhotos.remove
                  }
                  onPress={() => void remove(full)}
                />
              )}
            </View>
          </View>
        )}
      </Modal>
    </View>
  );
}

/** Upload photos taken while adding an item (kept only if the person chose to). */
export async function uploadItemPhotos(itemId: string, images: string[]): Promise<number> {
  let failed = 0;
  for (const image of images) {
    try {
      await api('POST', `/v1/items/${itemId}/photos`, { image, kind: 'product' });
    } catch {
      failed++;
    }
  }
  return failed;
}
