import * as ImagePicker from 'expo-image-picker';

/**
 * A photo for MERA to read (a label or a receipt), as base64 JPEG. The camera, or a photo already
 * on the phone. Labels can be cropped to the printed codes, which reads much better.
 * Returns null when the person cancels; throws when the camera or photos are not allowed.
 */
export async function pickPhoto(
  source: 'camera' | 'library',
  opts: { crop: boolean },
): Promise<string | null> {
  const perm =
    source === 'camera'
      ? await ImagePicker.requestCameraPermissionsAsync()
      : await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!perm.granted) throw new Error('denied');
  const options: ImagePicker.ImagePickerOptions = {
    mediaTypes: ['images'],
    quality: 0.7,
    base64: true,
    allowsEditing: opts.crop,
    exif: false,
  };
  const r =
    source === 'camera'
      ? await ImagePicker.launchCameraAsync(options)
      : await ImagePicker.launchImageLibraryAsync(options);
  if (r.canceled || !r.assets[0]) return null;
  const a = r.assets[0];
  // On the web the photo comes as a data: URL.
  return a.base64 ?? (a.uri.startsWith('data:') ? a.uri : null);
}
