const shots = [
  [
    "stage",
    "Play the Stadium",
    "Colored notes approaching the fret buttons on a concert stage",
  ],
  ["gear", "Gear Vault", "A volcanic guitar beside the fretboard preview"],
  ["tour", "World Tour", "Choose a House song on the World Tour setlist"],
  [
    "theater",
    "Velvet Thunder",
    "Play guitar under the red lights of the Grand Theater",
  ],
];
const gallery = document.querySelector(".gallery");
const images = gallery.querySelectorAll(".rail img");
let index = 0;

function show(step) {
  index = (index + step + shots.length) % shots.length;
  images.forEach((image, position) => {
    const slide = (index + position - 1 + shots.length) % shots.length;
    image.src = shots[slide][0] + ".webp";
  });
  images[1].alt = shots[index][2];
  gallery.querySelector("figcaption").textContent = shots[index][1];
}

gallery.querySelectorAll("[data-step]").forEach((button) => {
  button.addEventListener("click", () => show(Number(button.dataset.step)));
});
gallery.addEventListener("keydown", (event) => {
  if (event.key === "ArrowLeft") show(-1);
  if (event.key === "ArrowRight") show(1);
});
let start;
gallery.addEventListener(
  "touchstart",
  (event) => {
    start = event.touches.length === 1 ? event.touches[0] : null;
  },
  { passive: true },
);
gallery.addEventListener("touchend", (event) => {
  if (!start) return;
  const end = event.changedTouches[0];
  const distance = end.clientX - start.clientX;
  if (Math.abs(distance) > Math.max(44, Math.abs(end.clientY - start.clientY)))
    show(distance < 0 ? 1 : -1);
  start = null;
});
show(0);
