const CHANNEL_ICON_SIZE = 256;

function blobAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error('Could not read resized channel icon'));
    reader.readAsDataURL(blob);
  });
}

/** Centre-crop and encode locally so the server only receives a 256px WebP. */
export async function resizeChannelIcon(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) throw new Error('Choose an image file');
  const image = await createImageBitmap(file);
  try {
    if (!(image.width > 0 && image.height > 0)) throw new Error('The image is empty');
    const sourceSize = Math.min(image.width, image.height);
    const sourceX = (image.width - sourceSize) / 2;
    const sourceY = (image.height - sourceSize) / 2;
    const canvas = document.createElement('canvas');
    canvas.width = CHANNEL_ICON_SIZE;
    canvas.height = CHANNEL_ICON_SIZE;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Image resizing is unavailable');
    context.drawImage(
      image,
      sourceX,
      sourceY,
      sourceSize,
      sourceSize,
      0,
      0,
      CHANNEL_ICON_SIZE,
      CHANNEL_ICON_SIZE,
    );
    const webp = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (blob) => blob ? resolve(blob) : reject(new Error('WebP encoding is unavailable')),
        'image/webp',
        0.86,
      );
    });
    if (webp.type !== 'image/webp') throw new Error('This browser could not encode WebP');
    return blobAsDataUrl(webp);
  } finally {
    image.close();
  }
}
