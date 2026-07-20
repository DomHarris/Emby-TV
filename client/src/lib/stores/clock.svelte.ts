export const clock = $state({ now: Date.now() });

setInterval(() => {
  clock.now = Date.now();
}, 10_000);

document.addEventListener('visibilitychange', () => {
  if (!document.hidden) clock.now = Date.now();
});
