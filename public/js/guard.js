// Playful Phantom detector. It only shows the local notice; nothing is recorded or sent.
(() => {
  const seen = new WeakMap();

  function tease(back) {
    if (document.querySelector('.word-alert')) return;
    const box = document.createElement('div');
    box.className = 'word-alert';
    box.innerHTML = '<div role="alertdialog" aria-modal="true" aria-labelledby="word-alert-title"><h2 id="word-alert-title">phantom keh ☹️</h2><p>We see you 😂</p><button class="button" type="button">I\'m sorry daddy😭</button></div>';
    document.body.append(box);
    const ok = box.querySelector('button');
    const close = () => { box.remove(); back.focus(); };
    ok.addEventListener('click', close);
    ok.addEventListener('keydown', ev => {
      if (ev.key === 'Tab') ev.preventDefault();
      if (ev.key === 'Escape') close();
    });
    back.blur();
    ok.focus();
  }

  document.addEventListener('input', ev => {
    const el = ev.target;
    if (!el.matches?.('input, textarea')) return;
    const type = String(el.type || '').toLowerCase();
    if (['file', 'password', 'hidden'].includes(type)) return;
    const count = (el.value.match(/phantom/gi) || []).length;
    if (count > (seen.get(el) || 0)) tease(el);
    seen.set(el, count);
  }, true);
})();
