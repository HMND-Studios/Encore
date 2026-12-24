const watch = document.querySelector(".watch");
const demo = document.querySelector("#demo");
const video = demo.querySelector("video");

watch.addEventListener("click", (event) => {
  if (
    !demo.showModal ||
    event.metaKey ||
    event.ctrlKey ||
    event.shiftKey ||
    event.altKey
  )
    return;
  event.preventDefault();
  const portrait = matchMedia("(orientation: portrait)").matches;
  demo.classList.toggle("portrait", portrait);
  video.src = portrait ? "demo-vertical.mp4" : watch.href;
  demo.showModal();
  // Native controls remain available if the browser requires another tap.
  video.play().catch(() => {});
});

demo.querySelector("button").addEventListener("click", () => demo.close());
demo.addEventListener("click", (event) => {
  if (event.target === demo) demo.close();
});
demo.addEventListener("close", () => {
  video.pause();
  video.removeAttribute("src");
  video.load();
  watch.focus({ preventScroll: true });
});
