(() => {
  'use strict';

  const MODULE = 'CookieLogin';
  let input = null;
  let busy = false;
  let cancelTimer = 0;

  function cookiesFromToken(token) {
    const lists = [
      token?.cookie_info?.cookies,
      token?.raw?.data?.cookie_info?.cookies,
      token?.raw?.cookie_info?.cookies,
      token?.cookies,
      Array.isArray(token) ? token : null
    ];
    const list = lists.find(Array.isArray);

    if (!list) {
      return [];
    }

    return list
      .filter((cookie) => cookie && typeof cookie.name === 'string' && typeof cookie.value === 'string')
      .map((cookie) => ({
        name: cookie.name,
        value: cookie.value,
        expires: Number(cookie.expires) || 0,
        httpOnly: Boolean(cookie.http_only ?? cookie.httpOnly),
        secure: Boolean(cookie.secure)
      }));
  }

  function domainsFromToken(token) {
    const lists = [
      token?.cookie_info?.domains,
      token?.raw?.data?.cookie_info?.domains,
      token?.raw?.cookie_info?.domains,
      token?.domains
    ];
    const list = lists.find(Array.isArray);
    return list && list.length ? list.filter((domain) => typeof domain === 'string') : ['.bilibili.com'];
  }

  function invalid(message) {
    const module = getMod(MODULE);
    if (module?.on) {
      setModuleOn(module, false);
    }
    console.warn(`[CookieLogin] ${message}`);
  }

  function finish() {
    busy = false;
    clearTimeout(cancelTimer);
    cancelTimer = 0;

    if (input) {
      input.remove();
      input = null;
    }
  }

  function writeDirect(cookies) {
    let count = 0;

    for (const cookie of cookies) {
      if (!cookie?.name || !cookie?.value) {
        continue;
      }

      let value = `${cookie.name}=${cookie.value}; path=/; domain=.bilibili.com`;

      if (cookie.expires) {
        value += `; expires=${new Date(cookie.expires * 1000).toUTCString()}`;
      }

      if (cookie.secure) {
        value += '; secure';
      }

      try {
        document.cookie = value;
        count += 1;
      } catch {

      }
    }

    return document.cookie.includes('SESSDATA=')
      ? { ok: true, count }
      : { ok: false, error: 'SESSDATA 写入失败' };
  }

  function sendCookies(cookies) {
    return new Promise((resolve) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      const timer = setTimeout(() => {
        cleanup();
        resolve(writeDirect(cookies));
      }, 6000);

      function cleanup() {
        clearTimeout(timer);
        window.removeEventListener('message', listener);
      }

      function listener(event) {
        if (event.source !== window || event.origin !== location.origin) {
          return;
        }

        const data = event.data;

        if (!data || data.channel !== 'solstice-token-login' || data.type !== 'result' || data.id !== id) {
          return;
        }

        cleanup();

        if (data.ok) {
          resolve({ ok: true, count: Number(data.count) || 0 });
          return;
        }

        if (data.error) {
          console.warn(`[CookieLogin] bridge: ${data.error}`);
        }

        resolve(writeDirect(cookies));
      }

      window.addEventListener('message', listener);
      window.postMessage({
        channel: 'solstice-token-login',
        type: 'cookies',
        id,
        cookies
      }, location.origin);
    });
  }

  async function load(file) {
    if (!file || busy) {
      return;
    }

    busy = true;
    let text;

    try {
      text = await file.text();
    } catch {
      invalid('文件读取失败');
      finish();
      return;
    }

    let token;

    try {
      token = JSON.parse(text);
    } catch {
      invalid('JSON 解析失败');
      finish();
      return;
    }

    const cookies = cookiesFromToken(token);
    const sessdata = cookies.find((cookie) => cookie.name === 'SESSDATA');

    if (!sessdata || !sessdata.value) {
      invalid('缺少 SESSDATA');
      finish();
      return;
    }

    if (sessdata.expires && sessdata.expires * 1000 <= Date.now()) {
      invalid('SESSDATA 已过期');
      finish();
      return;
    }

    const domains = domainsFromToken(token);
    for (const cookie of cookies) {
      cookie.domains = domains;
    }

    const result = await sendCookies(cookies);

    if (!result.ok) {
      invalid(result.error || 'Cookie 写入失败');
    }

    finish();
  }

  function pick() {
    if (busy) {
      return;
    }

    if (input) {
      input.remove();
      input = null;
    }

    let selected = false;
    input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json,application/json';
    input.style.display = 'none';
    input.addEventListener('change', () => {
      selected = true;
      clearTimeout(cancelTimer);
      cancelTimer = 0;
      const file = input?.files?.[0];

      if (!file) {
        invalid('没有选择文件');
        finish();
        return;
      }

      load(file);
    });
    input.addEventListener('cancel', () => {
      clearTimeout(cancelTimer);
      cancelTimer = setTimeout(() => {
        if (selected || busy) {
          return;
        }

        invalid('没有选择文件');
        finish();
      }, 800);
    });
    document.body.append(input);

    try {
      input.click();
    } catch {
      invalid('无法打开文件选择器');
      finish();
    }
  }

  document.addEventListener('solstice:module-toggle', (event) => {
    const detail = event.detail;

    if (detail?.name !== MODULE) {
      return;
    }

    if (detail.enabled) {
      pick();
    } else {
      finish();
    }
  });

  register({
    name: MODULE,
    desc: 'Injects Bilibili login cookies from a token file.',
    cat: 'Misc',
    nm: { l: 'cookielogin', ls: 'cookie login', n: 'CookieLogin', ns: 'Cookie Login' },
    disp: '',
    settings: [],
    defaultOn: false,
    onEnable() {}
  });
})();

