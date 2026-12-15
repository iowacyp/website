(() => {
  const portraitPhone = matchMedia('(orientation: portrait) and (max-width: 600px) and (pointer: coarse)');
  if (!portraitPhone.matches || typeof HTMLDialogElement === 'undefined') return;

  const dialog = document.createElement('dialog');
  dialog.className = 'cyp-rotate';
  dialog.setAttribute('aria-labelledby', 'cyp-rotate-title');
  dialog.innerHTML = `
    <h2 id="cyp-rotate-title">Turn your phone sideways</h2>
    <p>Landscape gives you more room to play.</p>
    <form method="dialog"><button autofocus>Continue in portrait</button></form>
  `;
  document.body.append(dialog);

  function onRotate(event) {
    if (!event.matches) dialog.close();
  }

  dialog.addEventListener('close', () => {
    portraitPhone.removeEventListener('change', onRotate);
    dialog.remove();
  }, { once: true });
  portraitPhone.addEventListener('change', onRotate);
  dialog.showModal();
})();
