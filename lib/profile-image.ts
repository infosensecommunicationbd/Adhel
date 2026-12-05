/* Profile pictures arrive as whatever the phone camera produced: several
   megabytes, and almost never square. Every place the shop shows one is a
   circle, so the crop is done here, once, before the file is stored — rather
   than left to each avatar's CSS, where a portrait photo ends up centred on a
   collar instead of a face and every size crops it differently.
   Downscaling at the same time is what makes it load quickly: 250px is roughly
   three times the largest circle the site draws, so it stays sharp on retina
   screens while costing a fraction of the original. */
export const AVATAR_SIZE = 250;

/* Returns the original file untouched when the browser cannot decode it, so an
   unsupported or corrupt upload still reaches the server and the shopper gets a
   real error rather than a silent no-op. */
export async function squareImageFile(
  file: File,
  size: number = AVATAR_SIZE,
): Promise<File> {
  if (!file.type.startsWith("image/")) return file;

  let bitmap: ImageBitmap;
  try {
    /* from-image honours the EXIF rotation a phone writes, so a portrait taken
       sideways is not stored sideways. */
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    return file;
  }

  try {
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const context = canvas.getContext("2d");
    if (!context) return file;

    /* Cover, not contain: the largest centred square of the source, which is
       what object-fit: cover would have shown — without the letterboxing a
       contain fit would leave inside a circle. */
    const edge = Math.min(bitmap.width, bitmap.height);
    context.imageSmoothingQuality = "high";
    context.drawImage(
      bitmap,
      (bitmap.width - edge) / 2,
      (bitmap.height - edge) / 2,
      edge,
      edge,
      0,
      0,
      size,
      size,
    );

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/webp", 0.9),
    );
    if (!blob) return file;

    const base = file.name.replace(/\.[^.]+$/, "") || "profile";
    return new File([blob], `${base}.webp`, {
      type: "image/webp",
      lastModified: file.lastModified,
    });
  } finally {
    bitmap.close();
  }
}
