// Surface geometry shared by the page's engine and the map worker: it uses neither the page's DOM
// nor the worker's globals (tsconfig.browser.json and tsconfig.worker.json both check it).
const MINIMUM_RIM_BEZEL = 4;
const REFRACTION_LOOKUP_SAMPLES = 256;
const OUTER_SHAPES = Object.freeze(["round", "superellipse"] as const);
const DEFAULTS = Object.freeze({
  width: 320,
  height: 180,
  radii: Object.freeze([28, 28, 28, 28]),
  bezel: 22,
  thickness: 18,
  ior: 1.45,
  maxDisplacement: 18,
  specularStrength: 0.72,
  lightX: -0.55,
  lightY: -0.84,
  mapWidth: 320,
  mapHeight: 180,
  outerShape: "round",
  cornerExponent: 4,
});

export type OuterShape = (typeof OUTER_SHAPES)[number];

// Options as the engine, the Lab or a worker message give them; anything that is not a finite
// number falls back to the default.
export interface SurfaceOptionsInput {
  width?: unknown;
  height?: unknown;
  radii?: unknown;
  radius?: unknown;
  bezel?: unknown;
  thickness?: unknown;
  ior?: unknown;
  maxDisplacement?: unknown;
  specularStrength?: unknown;
  lightX?: unknown;
  lightY?: unknown;
  mapWidth?: unknown;
  mapHeight?: unknown;
  outerShape?: unknown;
  cornerExponent?: unknown;
}

export type SurfaceOptions = ReturnType<typeof normalizeSurfaceOptions>;

// Which maps to build. The normal/rim map is always built: the highlight is baked from it.
export interface SurfaceMapOutputs {
  displacement?: boolean;
  normalMap?: boolean;
}

export interface LightVector {
  x: number;
  y: number;
  strength?: number;
}

export interface HighlightLighting {
  light?: LightVector;
  slope?: number;
}

// The protocol of the surface map worker. A result carries either PNG blobs or raw
// bytes, by what the worker could encode; a failure carries only its message.
export interface SurfaceMapRequest {
  id: number;
  options?: SurfaceOptionsInput;
  outputs?: SurfaceMapOutputs;
  lighting?: HighlightLighting;
}

export interface SurfaceMapResult {
  id: number;
  width: number;
  height: number;
  options: SurfaceOptions;
  byteLength: number;
  lighting: HighlightLighting;
  highlightBlob?: Blob;
  displacementBlob?: Blob;
  highlightBuffer?: ArrayBuffer;
  displacementBuffer?: ArrayBuffer;
  specularBuffer?: ArrayBuffer;
}

export interface SurfaceMapFailure {
  id: number;
  error: string;
}

export type SurfaceMapReply = SurfaceMapResult | SurfaceMapFailure;

function finiteNumber(value: unknown, fallback: number): number {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, value));
}

function smootherstep(minimum: number, maximum: number, value: number): number {
  const progress = clamp((value - minimum) / Math.max(1e-6, maximum - minimum), 0, 1);
  return progress * progress * progress * (progress * (progress * 6 - 15) + 10);
}

function normalizedRadii(value: unknown, width: number, height: number): number[] {
  const source: readonly unknown[] = Array.isArray(value) ? value : [value, value, value, value];
  const radii = [0, 1, 2, 3].map((index) => clamp(
    finiteNumber(source[index], finiteNumber(source[0], DEFAULTS.radii[index])),
    0,
    Math.min(width, height) / 2,
  ));
  const sums = [
    width / Math.max(1e-6, radii[0] + radii[1]),
    width / Math.max(1e-6, radii[3] + radii[2]),
    height / Math.max(1e-6, radii[0] + radii[3]),
    height / Math.max(1e-6, radii[1] + radii[2]),
  ];
  const scale = Math.min(1, ...sums);
  return radii.map((radius) => radius * scale);
}

function normalizedOuterShape(value: unknown): OuterShape {
  return OUTER_SHAPES.find((shape) => shape === value) ?? DEFAULTS.outerShape;
}

function normalizeSurfaceOptions(options: SurfaceOptionsInput = {}) {
  const width = clamp(finiteNumber(options.width, DEFAULTS.width), 8, 4096);
  const height = clamp(finiteNumber(options.height, DEFAULTS.height), 8, 4096);
  const radii = normalizedRadii(options.radii ?? options.radius ?? DEFAULTS.radii, width, height);
  const requestedBezel = clamp(
    finiteNumber(options.bezel, DEFAULTS.bezel),
    2,
    Math.max(2, Math.min(width, height) / 2),
  );
  const thickness = clamp(finiteNumber(options.thickness, DEFAULTS.thickness), 1, 96);
  const ior = clamp(finiteNumber(options.ior, DEFAULTS.ior), 1.01, 2.5);
  const maxDisplacement = clamp(
    finiteNumber(options.maxDisplacement, DEFAULTS.maxDisplacement),
    0.5,
    Math.min(64, Math.min(width, height) / 3),
  );
  const specularStrength = clamp(
    finiteNumber(options.specularStrength, DEFAULTS.specularStrength),
    0,
    1,
  );
  let lightX = finiteNumber(options.lightX, DEFAULTS.lightX);
  let lightY = finiteNumber(options.lightY, DEFAULTS.lightY);
  const lightLength = Math.hypot(lightX, lightY) || 1;
  lightX /= lightLength;
  lightY /= lightLength;
  const mapWidth = Math.round(clamp(finiteNumber(options.mapWidth, width), 8, 1024));
  const mapHeight = Math.round(clamp(finiteNumber(options.mapHeight, height), 8, 1024));
  const cornerExponent = clamp(
    finiteNumber(options.cornerExponent, DEFAULTS.cornerExponent),
    2,
    8,
  );
  const requestedOuterShape = normalizedOuterShape(options.outerShape);
  const outerShape: OuterShape = requestedOuterShape === "superellipse" && cornerExponent > 2
    ? "superellipse"
    : "round";
  const guard = Math.max(2, width / mapWidth, height / mapHeight);
  const dimensionBezelLimit = Math.max(0, Math.min(width, height) / 2 - guard);
  const effectiveBezel = Math.max(0, Math.min(
    requestedBezel,
    dimensionBezelLimit,
  ));
  const minimumRadius = Math.min(...radii);
  const normalTransitionDepth = minimumRadius <= 1
    ? 0
    : Math.min(effectiveBezel, Math.max(guard, Math.min(8, minimumRadius / 2)));
  const normalFieldSoftening = Math.max(guard, effectiveBezel * 0.25);
  const rimEligible = effectiveBezel >= MINIMUM_RIM_BEZEL;
  return {
    width,
    height,
    radii,
    requestedBezel,
    bezel: effectiveBezel,
    effectiveBezel,
    bezelGuard: guard,
    normalTransitionDepth,
    normalFieldSoftening,
    rimEligible,
    outerShape,
    cornerExponent,
    thickness,
    ior,
    maxDisplacement,
    specularStrength,
    lightX,
    lightY,
    mapWidth,
    mapHeight,
  };
}

function superellipsePoint(t: number, radius: number, exponent: number): { x: number; y: number } {
  const power = 2 / exponent;
  return {
    x: radius * Math.pow(Math.max(0, Math.cos(t)), power),
    y: radius * Math.pow(Math.max(0, Math.sin(t)), power),
  };
}

function superellipseCornerMetrics(x: number, y: number, radius: number, exponent: number) {
  const normalized = Math.pow(x / radius, exponent) + Math.pow(y / radius, exponent);
  let lower = 0;
  let upper = Math.PI / 2;
  let parameter = Math.atan2(y, x);
  const derivativeStep = 1e-4;

  function distanceSquared(t: number): number {
    const point = superellipsePoint(t, radius, exponent);
    return (point.x - x) ** 2 + (point.y - y) ** 2;
  }

  for (let iteration = 0; iteration < 12; iteration += 1) {
    const before = Math.max(lower, parameter - derivativeStep);
    const after = Math.min(upper, parameter + derivativeStep);
    const currentDistance = distanceSquared(parameter);
    const beforeDistance = distanceSquared(before);
    const afterDistance = distanceSquared(after);
    const span = Math.max(1e-9, after - before);
    const firstDerivative = (afterDistance - beforeDistance) / span;
    const halfSpan = Math.max(1e-9, (after - before) / 2);
    const secondDerivative = (afterDistance - 2 * currentDistance + beforeDistance)
      / (halfSpan * halfSpan);
    if (firstDerivative > 0) {
      upper = parameter;
    } else {
      lower = parameter;
    }
    const candidate = Number.isFinite(secondDerivative) && Math.abs(secondDerivative) > 1e-9
      ? parameter - firstDerivative / secondDerivative
      : Number.NaN;
    parameter = Number.isFinite(candidate) && candidate > lower && candidate < upper
      ? candidate
      : (lower + upper) / 2;
  }

  const boundary = superellipsePoint(parameter, radius, exponent);
  const distance = Math.hypot(x - boundary.x, y - boundary.y);
  const gradientX = Math.pow(Math.max(boundary.x, 1e-9) / radius, exponent - 1);
  const gradientY = Math.pow(Math.max(boundary.y, 1e-9) / radius, exponent - 1);
  const gradientLength = Math.hypot(gradientX, gradientY) || 1;
  return {
    distance: normalized <= 1 ? -distance : distance,
    normalX: gradientX / gradientLength,
    normalY: gradientY / gradientLength,
  };
}

function mapDimensions(width: unknown, height: unknown, devicePixelRatio: unknown = 1, maximumDimension: unknown = 512) {
  const safeWidth = clamp(finiteNumber(width, DEFAULTS.width), 8, 4096);
  const safeHeight = clamp(finiteNumber(height, DEFAULTS.height), 8, 4096);
  const pixelRatio = clamp(finiteNumber(devicePixelRatio, 1), 0.75, 2);
  const limit = clamp(finiteNumber(maximumDimension, 512), 96, 1024);
  const scale = Math.min(pixelRatio, limit / Math.max(safeWidth, safeHeight));
  return {
    width: Math.max(8, Math.round(safeWidth * scale)),
    height: Math.max(8, Math.round(safeHeight * scale)),
  };
}

function continuousOpticalNormal(
  x: number,
  y: number,
  edgeDistance: number,
  boundaryNormalX: number,
  boundaryNormalY: number,
  options: SurfaceOptions,
): { normalX: number; normalY: number } {
  if (
    edgeDistance <= 0
    || edgeDistance >= options.bezel
  ) {
    return { normalX: boundaryNormalX, normalY: boundaryNormalY };
  }

  // A four-side rational potential has full support across the surface. Unlike
  // independently clamped edge influences, it has no activation lines for a
  // wide bezel to expose as diagonal bands. Exact outline normals still own the
  // outer transition so the optical field remains tangent to the CSS shape.
  const softening = options.normalFieldSoftening;
  const left = x + softening;
  const right = options.width - x + softening;
  const top = y + softening;
  const bottom = options.height - y + softening;
  const potentialX = 1 / (right * right) - 1 / (left * left);
  const potentialY = 1 / (bottom * bottom) - 1 / (top * top);
  const potentialLength = Math.hypot(potentialX, potentialY);
  if (potentialLength < 1e-12) {
    return { normalX: boundaryNormalX, normalY: boundaryNormalY };
  }

  const potentialNormalX = potentialX / potentialLength;
  const potentialNormalY = potentialY / potentialLength;
  if (options.normalTransitionDepth <= 0) {
    return { normalX: potentialNormalX, normalY: potentialNormalY };
  }

  const blend = smootherstep(0, options.normalTransitionDepth, edgeDistance);
  const mixedX = boundaryNormalX * (1 - blend) + potentialNormalX * blend;
  const mixedY = boundaryNormalY * (1 - blend) + potentialNormalY * blend;
  const mixedLength = Math.hypot(mixedX, mixedY) || 1;
  return {
    normalX: mixedX / mixedLength,
    normalY: mixedY / mixedLength,
  };
}

function roundedRectMetrics(x: number, y: number, options: SurfaceOptions) {
  const px = x - options.width / 2;
  const py = y - options.height / 2;
  const signX = px < 0 ? -1 : 1;
  const signY = py < 0 ? -1 : 1;
  const cornerIndex = py < 0
    ? (px < 0 ? 0 : 1)
    : (px < 0 ? 3 : 2);
  const radius = options.radii[cornerIndex];
  const qx = Math.abs(px) - (options.width / 2 - radius);
  const qy = Math.abs(py) - (options.height / 2 - radius);
  const outsideX = Math.max(qx, 0);
  const outsideY = Math.max(qy, 0);
  let distance = Math.hypot(outsideX, outsideY) + Math.min(Math.max(qx, qy), 0) - radius;
  let normalX = 0;
  let normalY = 0;

  if (qx > 0 && qy > 0) {
    if (options.outerShape === "superellipse" && radius > 0) {
      const corner = superellipseCornerMetrics(qx, qy, radius, options.cornerExponent);
      distance = corner.distance;
      normalX = signX * corner.normalX;
      normalY = signY * corner.normalY;
    } else {
      const length = Math.hypot(qx, qy) || 1;
      normalX = signX * qx / length;
      normalY = signY * qy / length;
    }
  } else if (qx > qy) {
    normalX = signX;
  } else {
    normalY = signY;
  }

  const edgeDistance = Math.max(0, -distance);
  const opticalNormal = continuousOpticalNormal(
    x,
    y,
    edgeDistance,
    normalX,
    normalY,
    options,
  );

  return {
    inside: distance <= 0,
    edgeDistance,
    normalX: opticalNormal.normalX,
    normalY: opticalNormal.normalY,
  };
}

function refractionProfile(edgeProgress: number, options: SurfaceOptions): number {
  const progress = clamp(edgeProgress, 0, 1);
  if (progress >= 1) {
    return 0;
  }

  // Match the reference demo's convex-squircle section and Snell refraction.
  // Its 128-sample profile starts just inside the singular outer derivative;
  // doing the same keeps the useful bezel from collapsing into a few pixels.
  function lateralOffset(sampleProgress: number): number {
    const x = clamp(Math.max(sampleProgress, 1 / 128), 0, 1);
    const remaining = 1 - x;
    const base = Math.max(1e-9, 1 - Math.pow(remaining, 4));
    const height = Math.pow(base, 0.25);
    const derivative = Math.pow(remaining, 3) / Math.pow(base, 0.75);
    const normalLength = Math.hypot(derivative, 1) || 1;
    const normalX = -derivative / normalLength;
    const normalY = -1 / normalLength;
    const eta = 1 / options.ior;
    const dot = normalY;
    const refractedRoot = Math.sqrt(Math.max(0, 1 - eta * eta * (1 - dot * dot)));
    const refractedX = -(eta * dot + refractedRoot) * normalX;
    const refractedY = eta - (eta * dot + refractedRoot) * normalY;
    return Math.abs(refractedX * ((height * options.bezel + options.thickness) / refractedY));
  }

  const peakLateral = Math.max(1e-6, lateralOffset(1 / 128));
  return clamp(lateralOffset(progress) / peakLateral, 0, 1);
}

function createRefractionLookup(options: SurfaceOptions, sampleCount = REFRACTION_LOOKUP_SAMPLES): Float32Array {
  const values = new Float32Array(sampleCount + 1);
  for (let index = 0; index <= sampleCount; index += 1) {
    values[index] = refractionProfile(index / sampleCount, options);
  }
  return values;
}

function sampleRefractionLookup(edgeProgress: number, lookup: Float32Array): number {
  const position = clamp(edgeProgress, 0, 1) * (lookup.length - 1);
  const lower = Math.floor(position);
  const upper = Math.min(lookup.length - 1, lower + 1);
  const blend = position - lower;
  return lookup[lower] * (1 - blend) + lookup[upper] * blend;
}

interface SurfaceSample {
  displacementX: number;
  displacementY: number;
  normalX: number;
  normalY: number;
  rim: number;
}

function sampleNormalizedSurface(
  x: number,
  y: number,
  options: SurfaceOptions,
  refractionLookup: Float32Array | null = null,
  withDisplacement = true,
): SurfaceSample {
  if (!options.rimEligible) {
    return {
      displacementX: 0,
      displacementY: 0,
      normalX: 0,
      normalY: 0,
      rim: 0,
    };
  }
  const metrics = roundedRectMetrics(x, y, options);
  if (!metrics.inside) {
    return {
      displacementX: 0,
      displacementY: 0,
      normalX: 0,
      normalY: 0,
      rim: 0,
    };
  }
  if (metrics.edgeDistance >= options.bezel) {
    return {
      displacementX: 0,
      displacementY: 0,
      normalX: 0,
      normalY: 0,
      rim: 0,
    };
  }
  const edgeProgress = clamp(metrics.edgeDistance / options.bezel, 0, 1);
  let displacement = 0;
  if (withDisplacement) {
    const refraction = refractionLookup
      ? sampleRefractionLookup(edgeProgress, refractionLookup)
      : refractionProfile(edgeProgress, options);
    displacement = refraction * options.maxDisplacement;
  }
  const rim = Math.pow(1 - edgeProgress, 1.5);
  return {
    displacementX: -metrics.normalX * displacement,
    displacementY: -metrics.normalY * displacement,
    normalX: metrics.normalX,
    normalY: metrics.normalY,
    rim,
  };
}

function sampleSurface(x: number, y: number, rawOptions: SurfaceOptionsInput = {}): SurfaceSample {
  const sample = sampleNormalizedSurface(x, y, normalizeSurfaceOptions(rawOptions));
  return {
    displacementX: sample.displacementX,
    displacementY: sample.displacementY,
    normalX: sample.normalX,
    normalY: sample.normalY,
    rim: sample.rim,
  };
}

// A highlight-only surface skips the refraction lookup and displacement map;
// the normal/rim map is still built because the highlight is baked from it.
function createSurfaceMapGenerator(rawOptions: SurfaceOptionsInput = {}, outputs: SurfaceMapOutputs = {}) {
  const options = normalizeSurfaceOptions(rawOptions);
  const withDisplacement = outputs.displacement !== false;
  const refractionLookup = withDisplacement && options.rimEligible ? createRefractionLookup(options) : null;
  const pixelCount = options.mapWidth * options.mapHeight;
  const displacement = withDisplacement ? new Uint8ClampedArray(pixelCount * 4) : null;
  const specular = new Uint8ClampedArray(pixelCount * 4);
  let nextRow = 0;

  function step(maxRows = 24): boolean {
    const endRow = Math.min(options.mapHeight, nextRow + Math.max(1, Math.round(maxRows)));
    for (let y = nextRow; y < endRow; y += 1) {
      const surfaceY = (y + 0.5) / options.mapHeight * options.height;
      for (let x = 0; x < options.mapWidth; x += 1) {
        const surfaceX = (x + 0.5) / options.mapWidth * options.width;
        const sample = sampleNormalizedSurface(surfaceX, surfaceY, options, refractionLookup, withDisplacement);
        const offset = (y * options.mapWidth + x) * 4;
        if (displacement) {
          displacement[offset] = Math.round(128 + clamp(
            sample.displacementX / options.maxDisplacement,
            -1,
            1,
          ) * 127);
          displacement[offset + 1] = Math.round(128 + clamp(
            sample.displacementY / options.maxDisplacement,
            -1,
            1,
          ) * 127);
          displacement[offset + 2] = Math.round(sample.rim * 255);
          displacement[offset + 3] = 255;
        }

        specular[offset] = Math.round(128 + sample.normalX * 127);
        specular[offset + 1] = Math.round(128 + sample.normalY * 127);
        specular[offset + 2] = Math.round(sample.rim * 255);
        specular[offset + 3] = 255;
      }
    }
    nextRow = endRow;
    return nextRow >= options.mapHeight;
  }

  function result() {
    if (nextRow < options.mapHeight) {
      throw new Error("Liquid Glass surface maps are not complete.");
    }
    return {
      options,
      width: options.mapWidth,
      height: options.mapHeight,
      displacement,
      specular,
      byteLength: (displacement?.byteLength || 0) + specular.byteLength,
    };
  }

  return {
    options,
    step,
    result,
    get progress() {
      return nextRow / options.mapHeight;
    },
  };
}

const HIGHLIGHT_TINT = Object.freeze([240, 251, 255]);

// The rim highlight depends only on the surface normal and the light, never on
// the backdrop, so it is baked into a straight-alpha image painted above the
// tint instead of being recomputed inside the backdrop filter. Over a near-white
// tint, normal alpha compositing matches the former screen blend to within the
// tint's 6% shortfall from white.
function bakeSpecularHighlight(
  normalRim: Uint8ClampedArray,
  width: number,
  height: number,
  light: LightVector,
  slope: number | undefined,
): Uint8ClampedArray<ArrayBuffer> {
  const pixelCount = width * height;
  const highlight = new Uint8ClampedArray(pixelCount * 4);
  const lightX = Number(light.x) || 0;
  const lightY = Number(light.y) || 0;
  const bias = -lightX - lightY;
  const strength = clamp(Number(slope) || 0, 0, 1.35);
  for (let index = 0; index < pixelCount; index += 1) {
    const offset = index * 4;
    const shape = normalRim[offset + 3] / 255;
    const rim = normalRim[offset + 2] / 255;
    if (!shape || !rim) {
      continue;
    }
    const facing = clamp(
      2 * lightX * (normalRim[offset] / 255) + 2 * lightY * (normalRim[offset + 1] / 255) + bias,
      0,
      1,
    );
    const curve = clamp(0.88 * Math.pow(facing, 2.2) + 0.12, 0, 1);
    const alpha = clamp(curve * rim * strength, 0, 1) * shape;
    highlight[offset] = HIGHLIGHT_TINT[0];
    highlight[offset + 1] = HIGHLIGHT_TINT[1];
    highlight[offset + 2] = HIGHLIGHT_TINT[2];
    highlight[offset + 3] = Math.round(alpha * 255);
  }
  return highlight;
}

export type SurfaceMapGenerator = ReturnType<typeof createSurfaceMapGenerator>;
export type SurfaceMaps = ReturnType<SurfaceMapGenerator["result"]>;

function generateSurfaceMaps(options: SurfaceOptionsInput = {}, outputs: SurfaceMapOutputs = {}): SurfaceMaps {
  const generator = createSurfaceMapGenerator(options, outputs);
  while (!generator.step(64)) {
    // Synchronous generation is reserved for workers and deterministic checks.
  }
  return generator.result();
}

function buildCacheKey(rawOptions: SurfaceOptionsInput = {}): string {
  const options = normalizeSurfaceOptions(rawOptions);
  const parts: (number | string)[] = [
    options.width,
    options.height,
  ];
  parts.push(...options.radii);
  if (options.outerShape === "superellipse") {
    parts.push(options.outerShape, options.cornerExponent);
  }
  parts.push(
    options.effectiveBezel,
    options.thickness,
    options.ior,
    options.maxDisplacement,
    options.specularStrength,
    options.mapWidth,
    options.mapHeight,
  );
  return parts.join(":");
}

export {
  MINIMUM_RIM_BEZEL,
  OUTER_SHAPES,
  DEFAULTS,
  normalizeSurfaceOptions,
  mapDimensions,
  roundedRectMetrics,
  refractionProfile,
  sampleSurface,
  createSurfaceMapGenerator,
  generateSurfaceMaps,
  bakeSpecularHighlight,
  buildCacheKey,
};
