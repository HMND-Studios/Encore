// Three supplies a no-op transform for the linear composer targets. On the
// direct path the same chunks apply the renderer's tone mapping and sRGB OETF.
export const displayColor = `
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
`;

export function rng(seed) {
  return () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
}
