(function () {
  const APP_BASE = '%APP_URL%';

  const topInput = document.getElementById('website-url');
  const bottomInput = document.getElementById('website-url-bottom');

  function normalizeUrl(raw) {
    const trimmed = String(raw ?? '').trim();
    if (!trimmed) return '';
    if (/^https?:\/\//i.test(trimmed)) return trimmed;
    return 'https://' + trimmed;
  }

  function focusInput(input, event) {
    if (event) event.preventDefault();
    if (!input) return;
    input.focus({ preventScroll: false });
    input.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  document.getElementById('signup-focus')?.addEventListener('click', function (e) {
    focusInput(topInput, e);
  });
  document.getElementById('footer-signup-focus')?.addEventListener('click', function (e) {
    focusInput(bottomInput, e);
  });
  document.getElementById('mobile-cta-url')?.addEventListener('click', function (e) {
    focusInput(topInput, e);
  });

  function registerWithUrl(normalized) {
    const target =
      APP_BASE.replace(/\/$/, '') + '/register?url=' + encodeURIComponent(normalized);
    window.location.href = target;
  }

  document.querySelectorAll('.url-hero-form').forEach(function (form) {
    form.addEventListener('submit', function (event) {
      event.preventDefault();
      const input = form.querySelector('.url-bar__input');
      if (!input) return;
      const normalized = normalizeUrl(input.value);
      if (!normalized) {
        input.focus();
        return;
      }
      registerWithUrl(normalized);
    });
  });

  var params = new URLSearchParams(window.location.search);
  var preset = params.get('url');
  if (preset && topInput) {
    topInput.value = preset;
  }
})();