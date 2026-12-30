// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type OpenCVInstance = any;

let cvPromise: Promise<OpenCVInstance> | null = null;
let loadedCv: OpenCVInstance | null = null;

/**
 * Lazily loads and initializes OpenCV.js once per session.
 */
export function loadOpenCV(): Promise<OpenCVInstance> {
  if (loadedCv) {
    return Promise.resolve(loadedCv);
  }
  if (cvPromise) {
    return cvPromise;
  }

  cvPromise = (async () => {
    const mod = await import('@techstark/opencv-js');
    // @techstark/opencv-js exports either the cv object directly or via default
    const candidate = (mod as { default?: OpenCVInstance }).default ?? mod;
    const cv =
      candidate && typeof candidate.then === 'function'
        ? await candidate
        : candidate;

    if (cv && typeof cv.Mat === 'function') {
      loadedCv = cv;
      return cv;
    }

    if (cv && typeof cv === 'object') {
      await new Promise<void>((resolve, reject) => {
        const timeout = window.setTimeout(() => {
          reject(new Error('OpenCV.js runtime initialization timed out.'));
        }, 20000);

        cv.onRuntimeInitialized = () => {
          window.clearTimeout(timeout);
          resolve();
        };
      });
      loadedCv = cv;
      return cv;
    }

    throw new Error('Failed to initialize OpenCV.js module.');
  })().catch((err) => {
    cvPromise = null;
    throw err;
  });

  return cvPromise;
}

export function getLoadedOpenCV(): OpenCVInstance | null {
  return loadedCv;
}
