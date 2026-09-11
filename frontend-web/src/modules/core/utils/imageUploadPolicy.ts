export const IMAGE_UPLOAD_POLICIES = {
  avatar: { maxDimension: 512, quality: 0.82, skipIfSmallerThanBytes: 80 * 1024 },
  attachment: { maxDimension: 1600, quality: 0.82, skipIfSmallerThanBytes: 200 * 1024 },
} as const;

export type ImageUploadKind = keyof typeof IMAGE_UPLOAD_POLICIES;
