import { supportsTransparentPixelsMimeType, supportsTransparentPixelsRef } from "./imageFormat";

export type ImageResponse = {
  url: string;
  naturalWidth: number;
  naturalHeight: number;
  mimeType?: string;
  preserveTransparency: boolean;
};

function getImageSizeFromUrl(url: string): Promise<{ naturalWidth: number; naturalHeight: number }> {
  return new Promise((resolve, reject) => {
    const image = new Image();

    image.onload = () => {
      resolve({
        naturalWidth: image.naturalWidth,
        naturalHeight: image.naturalHeight
      });
    };

    image.onerror = () => {
      reject(new Error("Unable to determine image dimensions"));
    };

    image.src = url;
  });
}

/**
 * Copies a file into memory. A link to a file on disk stops working as soon as the file is changed, moved, or deleted:
 * the image would still show, but the project could not be saved anymore.
 */
export async function readIntoMemory(file: File): Promise<Blob> {
  return new Blob([await file.arrayBuffer()], { type: file.type });
}

export async function uploadLocalImage(file: File): Promise<ImageResponse> {
  const objectUrl = URL.createObjectURL(await readIntoMemory(file));
  const mimeType = file.type?.trim() || undefined;
  const preserveTransparency = supportsTransparentPixelsMimeType(mimeType) || supportsTransparentPixelsRef(file.name);

  try {
    const size = await getImageSizeFromUrl(objectUrl);
    return {
      url: objectUrl,
      naturalWidth: size.naturalWidth,
      naturalHeight: size.naturalHeight,
      mimeType,
      preserveTransparency
    };
  } catch (error) {
    URL.revokeObjectURL(objectUrl);
    throw error;
  }
}
