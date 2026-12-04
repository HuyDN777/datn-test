import { File } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { Image, Platform } from 'react-native';
import { authStorage } from '../../auth/api/authApi';
import {
  IMAGE_UPLOAD_POLICIES, type ImageUploadKind,
} from '../../../../../frontend-web/src/modules/core/utils/imageUploadPolicy';

export type ImageUploadFile = { uri: string; name: string; type: string; width?: number; height?: number };

export async function imageUploadForm(file: ImageUploadFile): Promise<FormData> {
  const body = new FormData();
  if (Platform.OS === 'web') {
    const blob = await (await fetch(file.uri)).blob();
    body.append('file', blob, file.name);
  } else {
    body.append('file', { uri: file.uri, name: file.name, type: file.type } as unknown as Blob);
  }
  return body;
}

async function prepare(file: ImageUploadFile, kind: ImageUploadKind): Promise<ImageUploadFile> {
  const convert = ['image/heic', 'image/heif'].includes(file.type) || /\.hei[cf]$/i.test(file.name);
  if (Platform.OS === 'web' || !/^(file|content):/.test(file.uri)
      || (!convert && !['image/jpeg', 'image/jpg', 'image/png'].includes(file.type))) return file;
  try {
    const { width, height } = file.width && file.height ? { width: file.width, height: file.height }
      : await new Promise<{ width: number; height: number }>((resolve, reject) => {
        Image.getSize(file.uri, (width, height) => resolve({ width, height }), reject);
      });
    const { maxDimension, quality } = IMAGE_UPLOAD_POLICIES[kind];
    const resize = Math.max(width, height) > maxDimension;
    if ((!resize && !convert) || width * height > 40_000_000) return file;
    const png = !convert && file.type === 'image/png';
    const context = ImageManipulator.manipulate(file.uri);
    try {
      if (resize) context.resize(width >= height ? { width: maxDimension } : { height: maxDimension });
      const image = await context.renderAsync();
      try {
        const result = await image.saveAsync({ format: png ? SaveFormat.PNG : SaveFormat.JPEG, compress: quality });
        return { ...file, uri: result.uri, width: result.width, height: result.height,
          name: convert ? file.name.replace(/\.[^.]+$/, '') + '.jpg' : file.name,
          type: png ? 'image/png' : 'image/jpeg' };
      } finally {
        image.release();
      }
    } finally {
      context.release();
    }
  } catch {
    return file;
  }
}

export async function withPreparedImageUpload<T>(
  file: ImageUploadFile, kind: ImageUploadKind, upload: (file: ImageUploadFile) => Promise<T>,
): Promise<T> {
  const epoch = authStorage.sessionEpoch();
  const prepared = await prepare(file, kind);
  try {
    if (epoch !== authStorage.sessionEpoch()) throw new Error('Phiên đăng nhập đã thay đổi.');
    return await upload(prepared);
  } finally {
    if (prepared.uri !== file.uri) {
      try {
        new File(prepared.uri).delete();
      } catch {
        // The native cache may have already evicted the derivative.
      }
    }
  }
}
