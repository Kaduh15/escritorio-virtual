(() => {
  const toast = document.querySelector('[data-toast]');
  let toastTimer;

  function showToast(message) {
    if (!toast) return;
    toast.textContent = message;
    toast.classList.add('is-visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove('is-visible'), 2200);
  }

  // Menu mobile
  const navToggle = document.querySelector('.nav-toggle');
  const nav = document.getElementById('site-nav');
  if (navToggle && nav) {
    navToggle.addEventListener('click', () => {
      const open = nav.classList.toggle('is-open');
      navToggle.setAttribute('aria-expanded', String(open));
      navToggle.setAttribute('aria-label', open ? 'Fechar menu' : 'Abrir menu');
    });
    nav.addEventListener('click', (event) => {
      if (event.target instanceof HTMLAnchorElement) {
        nav.classList.remove('is-open');
        navToggle.setAttribute('aria-expanded', 'false');
        navToggle.setAttribute('aria-label', 'Abrir menu');
      }
    });
  }

  // Copiar comandos
  async function copyText(text) {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch {
      // usa fallback abaixo
    }
    try {
      const area = document.createElement('textarea');
      area.value = text;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      const ok = document.execCommand('copy');
      area.remove();
      return ok;
    } catch {
      return false;
    }
  }

  const copyTimers = new WeakMap();
  document.querySelectorAll('[data-copy-target]').forEach((button) => {
    const label = (button.textContent || 'Copiar').trim();
    button.setAttribute('data-label', label);
    button.addEventListener('click', async () => {
      const target = document.getElementById(button.getAttribute('data-copy-target') || '');
      if (!target) return;
      const text = (target.textContent || '').replace(/^\$ /gm, '');
      const ok = await copyText(text);
      clearTimeout(copyTimers.get(button));
      button.textContent = ok ? 'Copiado!' : 'Erro';
      button.classList.toggle('is-copied', ok);
      showToast(ok ? 'Comando copiado para a área de transferência.' : 'Não foi possível copiar. Selecione o texto manualmente.');
      copyTimers.set(
        button,
        setTimeout(() => {
          button.textContent = button.getAttribute('data-label') || label;
          button.classList.remove('is-copied');
        }, 1800),
      );
    });
  });

  // Galeria com abas acessíveis
  const gallery = document.querySelector('[data-gallery]');
  if (gallery) {
    const tabs = Array.from(gallery.querySelectorAll('[data-gallery-tab]'));
    const panels = Array.from(gallery.querySelectorAll('[data-gallery-panel]'));

    function activate(key, focusTab) {
      tabs.forEach((tab) => {
        const active = tab.getAttribute('data-gallery-tab') === key;
        tab.classList.toggle('is-active', active);
        tab.setAttribute('aria-selected', String(active));
        tab.tabIndex = active ? 0 : -1;
        if (active && focusTab) tab.focus();
      });
      panels.forEach((panel) => {
        const active = panel.getAttribute('data-gallery-panel') === key;
        panel.classList.toggle('is-active', active);
        panel.hidden = !active;
      });
    }

    tabs.forEach((tab, index) => {
      tab.addEventListener('click', () => activate(tab.getAttribute('data-gallery-tab') || '', false));
      tab.addEventListener('keydown', (event) => {
        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
        event.preventDefault();
        let next = index;
        if (event.key === 'ArrowRight') next = (index + 1) % tabs.length;
        if (event.key === 'ArrowLeft') next = (index - 1 + tabs.length) % tabs.length;
        if (event.key === 'Home') next = 0;
        if (event.key === 'End') next = tabs.length - 1;
        activate(tabs[next].getAttribute('data-gallery-tab') || '', true);
      });
    });
  }

})();
