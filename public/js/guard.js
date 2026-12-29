// Teases anyone who types "phantom" (any case, even inside another word). Nothing is blocked.
(() => {
  const seen = new WeakMap(); // how many times each box already contained the word

  function tease(back) {
    if (document.querySelector('.word-alert')) return;
    const box = document.createElement('div');
    box.className = 'word-alert';
    box.innerHTML = '<div role="alertdialog" aria-modal="true" aria-labelledby="word-alert-title"><h2 id="word-alert-title">phantom keh ☹️</h2><button class="button" type="button">I\'m sorry daddy😭</button></div>';
    document.body.append(box);
    const ok = box.querySelector('button');
    const close = () => { box.remove(); back.focus(); };
    ok.addEventListener('click', close);
    ok.addEventListener('keydown', ev => { if (ev.key === 'Tab') ev.preventDefault(); if (ev.key === 'Escape') close(); });
    back.blur(); // drop the phone keyboard so the popup is in view
    ok.focus();
  }

  document.addEventListener('input', ev => {
    const el = ev.target;
    if (!el.matches?.('input, textarea') || el.type === 'file') return;
    const count = (el.value.match(/phantom/gi) || []).length;
    if (count > (seen.get(el) || 0)) tease(el);
    seen.set(el, count);
  }, true);
})();
