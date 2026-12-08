(function () {
  const APP_BASE = '%APP_URL%';
  const INVALID_HINT = 'Enter a full website link, like yourbusiness.com.';

  const topInput = document.getElementById('website-url');
  const bottomInput = document.getElementById('website-url-bottom');

  function normalizeUrl(raw) {
    const trimmed = String(raw ?? '').trim();
    if (!trimmed) return '';
    if (/^https?:\/\//i.test(trimmed)) return trimmed;
    return 'https://' + trimmed;
  }

  function isPlausibleWebsiteUrl(raw) {
    const trimmed = String(raw ?? '').trim();
    if (!trimmed) return false;
    try {
      const u = new URL(normalizeUrl(trimmed));
      const host = u.hostname;
      if (!host || !host.includes('.')) return false;
      if (host.endsWith('.')) return false;
      return u.protocol === 'http:' || u.protocol === 'https:';
    } catch {
      return false;
    }
  }

  function focusInput(input, event) {
    if (event) event.preventDefault();
    if (!input) return;
    input.focus({ preventScroll: false });
    input.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  document.getElementById('mobile-cta-url')?.addEventListener('click', function (e) {
    focusInput(topInput, e);
  });

  function startWithUrl(normalized) {
    const target =
      APP_BASE.replace(/\/$/, '') + '/start?url=' + encodeURIComponent(normalized);
    window.location.href = target;
  }

  function hintForForm(form) {
    const wrap = form.closest('.hero-url__url-wrap');
    return wrap ? wrap.querySelector('.url-bar__hint') : null;
  }

  function clearFieldError(form, input) {
    input.classList.remove('url-bar__input--needs-fix');
    const hint = hintForForm(form);
    if (hint) hint.hidden = true;
  }

  function showFieldError(form, input) {
    input.classList.add('url-bar__input--needs-fix');
    const hint = hintForForm(form);
    if (hint) {
      hint.textContent = INVALID_HINT;
      hint.hidden = false;
    }
    input.focus();
  }

  function syncSubmitButton(form, input) {
    const submit = form.querySelector('.url-bar__submit');
    if (!submit) return;
    const hasText = Boolean(String(input.value ?? '').trim());
    submit.disabled = !hasText;
  }

  document.querySelectorAll('.url-hero-form').forEach(function (form) {
    const input = form.querySelector('.url-bar__input');
    if (!input) return;

    syncSubmitButton(form, input);

    input.addEventListener('input', function () {
      clearFieldError(form, input);
      syncSubmitButton(form, input);
    });

    form.addEventListener('submit', function (event) {
      event.preventDefault();
      const normalized = normalizeUrl(input.value);
      if (!normalized || !isPlausibleWebsiteUrl(input.value)) {
        showFieldError(form, input);
        return;
      }
      clearFieldError(form, input);
      startWithUrl(normalized);
    });
  });

  var params = new URLSearchParams(window.location.search);
  var preset = params.get('url');
  if (preset && topInput) {
    topInput.value = preset;
    const topForm = topInput.closest('.url-hero-form');
    if (topForm) syncSubmitButton(topForm, topInput);
  }
  if (preset && bottomInput) {
    bottomInput.value = preset;
    const bottomForm = bottomInput.closest('.url-hero-form');
    if (bottomForm) syncSubmitButton(bottomForm, bottomInput);
  }
})();