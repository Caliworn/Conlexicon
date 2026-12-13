// The surface map worker, which the Liquid Glass engine starts as a module worker.
import * as geometry from "./liquid-glass-geometry.mts";

async function mapBlob(bytes: Uint8ClampedArray<ArrayBuffer>, width: number, height: number): Promise<Blob | null> {
  if (typeof OffscreenCanvas !== "function" || typeof ImageData !== "function") {
    return null;
  }
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext("2d", { alpha: true });
  if (!context || typeof canvas.convertToBlob !== "function") {
    return null;
  }
  context.putImageData(new ImageData(bytes, width, height), 0, 0);
  return canvas.convertToBlob({ type: "image/png" });
}

// Q2 asks only for the highlight; Q3 also needs the displacement map and the
// raw normal/rim bytes, which let a light change rebake the highlight.
self.addEventListener("message", async (event: MessageEvent<geometry.SurfaceMapRequest>) => {
  const requestId = event.data?.id;
  try {
    const outputs = event.data?.outputs || {};
    const maps = geometry.generateSurfaceMaps(event.data?.options || {}, outputs);
    const lighting = event.data?.lighting || {};
    const highlight = geometry.bakeSpecularHighlight(
      maps.specular,
      maps.width,
      maps.height,
      lighting.light || { x: 0, y: 0 },
      lighting.slope,
    );
    const [highlightBlob, displacementBlob] = await Promise.all([
      mapBlob(highlight, maps.width, maps.height),
      maps.displacement ? mapBlob(maps.displacement, maps.width, maps.height) : null,
    ]);
    const base: geometry.SurfaceMapResult = {
      id: requestId,
      width: maps.width,
      height: maps.height,
      options: maps.options,
      byteLength: maps.byteLength,
      lighting,
    };
    if (highlightBlob && (!maps.displacement || displacementBlob)) {
      const message: geometry.SurfaceMapResult = { ...base, highlightBlob };
      if (displacementBlob) message.displacementBlob = displacementBlob;
      if (outputs.normalMap) {
        message.specularBuffer = maps.specular.buffer;
        self.postMessage(message, [maps.specular.buffer]);
      } else {
        self.postMessage(message);
      }
      return;
    }
    const message: geometry.SurfaceMapResult = { ...base, highlightBuffer: highlight.buffer };
    const transfer = [highlight.buffer];
    if (maps.displacement) {
      message.displacementBuffer = maps.displacement.buffer;
      transfer.push(maps.displacement.buffer);
    }
    if (outputs.normalMap) {
      message.specularBuffer = maps.specular.buffer;
      transfer.push(maps.specular.buffer);
    }
    self.postMessage(message, transfer);
  } catch (error) {
    const failure: geometry.SurfaceMapFailure = {
      id: requestId,
      error: error instanceof Error ? error.message : String(error),
    };
    self.postMessage(failure);
  }
});
