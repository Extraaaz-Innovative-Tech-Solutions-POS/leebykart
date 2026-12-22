export interface CropPosition {
  x: number;
  y: number;
}

export interface SquareCrop {
  x: number;
  y: number;
  size: number;
}

export const AVATAR_IMAGE_SIZE = 512;

export function clampCropPosition(value: number) {
  return Math.min(1, Math.max(0, value));
}

/** Source pixels shared by the preview and the exported square. */
export function getAvatarCrop(
  width: number,
  height: number,
  zoom: number,
  position: CropPosition,
): SquareCrop {
  const size = Math.min(width, height) / Math.min(3, Math.max(1, zoom));
  return {
    x: (width - size) * clampCropPosition(position.x),
    y: (height - size) * clampCropPosition(position.y),
    size,
  };
}

export async function createAvatarCropFile(
  image: HTMLImageElement,
  crop: SquareCrop,
  originalName: string,
): Promise<File> {
  const canvas = document.createElement("canvas");
  canvas.width = AVATAR_IMAGE_SIZE;
  canvas.height = AVATAR_IMAGE_SIZE;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Could not prepare the profile photo");

  context.fillStyle = "#fff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.imageSmoothingQuality = "high";
  context.drawImage(
    image, crop.x, crop.y, crop.size, crop.size,
    0, 0, canvas.width, canvas.height,
  );
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, "image/jpeg", 0.92),
  );
  if (!blob) throw new Error("Could not prepare the profile photo");
  return new File([blob], `${originalName.replace(/\.[^.]+$/, "")}-profile.jpg`, {
    type: "image/jpeg",
  });
}
