(function () {
  var KEY = 'jz-lang';
  var lang = 'en';
  try {
    lang = localStorage.getItem(KEY) || 'en';
  } catch (_) {}
  var root = document.documentElement;

  function apply(l) {
    root.setAttribute('data-lang', l);
    root.lang = l === 'zh' ? 'zh-CN' : 'en';
  }
  apply(lang);

  function label(current) {
    return current === 'zh' ? 'EN' : '中文';
  }
  function ariaLabel(current) {
    return current === 'zh' ? 'Switch to English' : '切换到中文';
  }

  document.addEventListener('DOMContentLoaded', function () {
    var avatar = document.querySelector('.avatar');
    if (avatar) {
      var showFallback = function () {
        avatar.style.display = 'none';
        var fallback = avatar.parentNode && avatar.parentNode.nextElementSibling;
        if (fallback && fallback.classList.contains('avatar-placeholder')) {
          fallback.style.display = 'flex';
        }
      };
      avatar.addEventListener('error', showFallback);
      if (avatar.complete && avatar.naturalWidth === 0) showFallback();
    }

    var btn = document.getElementById('langToggle');
    if (!btn) return;

    function update(l) {
      btn.textContent = label(l);
      btn.setAttribute('aria-label', ariaLabel(l));
      btn.setAttribute('lang', l === 'zh' ? 'en' : 'zh-CN');
    }
    update(root.getAttribute('data-lang'));

    btn.addEventListener('click', function () {
      var next = root.getAttribute('data-lang') === 'zh' ? 'en' : 'zh';
      apply(next);
      try {
        localStorage.setItem(KEY, next);
      } catch (_) {}
      update(next);
    });
  });
})();
