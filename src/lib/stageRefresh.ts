/** Waiting until the canvas shows a changed or newly opened page, before a picture of it is taken. */

/** How long a picture may wait for images that are still loading. */
const IMAGE_TIMEOUT_MS = 10_000;

let loadingImages = 0;

/** Tells that an image on the canvas started loading. Call the returned function when it is done. */
export function trackLoadingImage(): () => void {
  loadingImages += 1;
  let done = false;
  return () => {
    if (!done) {
      done = true;
      loadingImages -= 1;
    }
  };
}

const sleep = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));

/** Two frames. Browsers draw no frames in a tab in the background, so there a short timer takes over. */
function nextFrames(): Promise<void> {
  return Promise.race([new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))), sleep(200)]);
}

/** Resolves when the canvas shows the current page, with its images. */
export async function waitForStageRefresh(): Promise<void> {
  await nextFrames();
  if (loadingImages === 0) {
    return;
  }
  const start = Date.now();
  while (loadingImages > 0 && Date.now() - start < IMAGE_TIMEOUT_MS) {
    await sleep(20);
  }
  await nextFrames();
}
