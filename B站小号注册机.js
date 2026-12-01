'use strict';

const crypto = require('crypto');
const fs = require('fs');
const readline = require('readline/promises');
const { stdin, stdout } = require('process');

const APPKEY = 'bb3101000e232e27';
const SECRET = '36efcfed79309338ced0380abd824ac1';
const UA = 'Mozilla/5.0 BiliDroid/6.4.0 (bbcallen@gmail.com)';

const URL_SEND = 'https://passport.bilibili.com/x/passport-login/email/send';
const URL_LOGIN = 'https://passport.bilibili.com/x/passport-login/login/email';
const URL_ZONE = 'https://api.bilibili.com/x/web-interface/zone';

function encodeParam(value) {
  let out = '';
  for (const b of Buffer.from(String(value), 'utf8')) {
    if (
      (b >= 0x30 && b <= 0x39) ||
      (b >= 0x41 && b <= 0x5a) ||
      (b >= 0x61 && b <= 0x7a) ||
      b === 0x2d || b === 0x2e || b === 0x5f || b === 0x7e
    ) {
      out += String.fromCharCode(b);
    } else if (b === 0x20) {
      out += '+';
    } else {
      out += '%' + b.toString(16).toUpperCase().padStart(2, '0');
    }
  }
  return out;
}

function signParams(params, secret = SECRET) {
  const query = Object.keys(params)
    .sort()
    .map((k) => `${encodeParam(k)}=${encodeParam(params[k])}`)
    .join('&');
  return crypto.createHash('md5').update(query + secret, 'utf8').digest('hex');
}

function commonParams(email) {
  return {
    actionKey: 'appkey',
    appkey: APPKEY,
    build: '6040000',
    channel: 'master',
    device: 'phone',
    disable_rcmd: '0',
    mobi_app: 'android',
    platform: 'android',
    statistics: JSON.stringify({ appId: 1, platform: 3, version: '6.4.0' }),
    ts: String(Math.floor(Date.now() / 1000)),
    email,
  };
}

async function postForm(url, params) {
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) body.append(k, v);
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'User-Agent': UA,
      'Content-Type': 'application/x-www-form-urlencoded',
      Referer: 'https://passport.bilibili.com/',
    },
    body,
    signal: AbortSignal.timeout(20000),
  });
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`HTTP ${res.status}: ${text.slice(0, 200)}`);
  }
}

async function checkRegion() {
  try {
    const res = await fetch(URL_ZONE, {
      headers: { 'User-Agent': UA },
      signal: AbortSignal.timeout(10000),
    });
    const j = await res.json();
    const d = j?.data || {};
    return { country: d.country || '?', ip: d.addr || '?', code: d.country_code };
  } catch {
    return null;
  }
}

function failHint(json) {
  const code = json?.code;
  if (code === -404) {
    return '返回 -404：国内 IP 会被拦，请挂海外代理/VPN 后重试';
  }
  if (code === -3) {
    return '返回 -3 签名错误：参数编码或 appkey/secret 不匹配';
  }
  if (code === -400) {
    return '返回 -400 请求错误：参数缺失或被风控（可能需要验证码/设备信息）';
  }
  if (code === -105) {
    return '返回 -105：验证码错误或已过期';
  }
  if (code === -1) {
    return '返回 -1：账号被风控，需人工验证';
  }
  return `接口返回 code=${code}: ${json?.message || ''}`;
}

async function main() {
  const args = process.argv.slice(2).filter((a) => !a.startsWith('-'));
  const rl = args.length >= 2 ? null : readline.createInterface({ input: stdin, output: stdout });

  let email = args[0];
  if (!email) email = (await rl.question('邮箱: ')).trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    console.error('邮箱格式不对');
    process.exit(1);
  }

  const zone = await checkRegion();
  if (zone) {
    console.log(`当前出口: ${zone.ip} (${zone.country})`);
    if (zone.code === 86) {
      console.log('出口在国内，email/send 会返回 -404，请先挂海外代理');
    }
  }

  const sendParams = commonParams(email);
  sendParams.sign = signParams(sendParams);
  console.log('\n[1/2] 发送验证码 ...');
  const sendRes = await postForm(URL_SEND, sendParams);
  console.log('     ', JSON.stringify(sendRes));
  if (sendRes.code !== 0) {
    console.error('发送失败:', failHint(sendRes));
    process.exit(1);
  }
  const isNew = sendRes.data?.is_new === true;
  const captchaKey = sendRes.data?.captcha_key || '';
  console.log(`       is_new=${isNew}（true 表示这是新邮箱，登录时自动注册）`);
  if (sendRes.data?.recaptcha_url) {
    console.log('       需要人机验证:', sendRes.data.recaptcha_url);
  }

  let code = args[1];
  if (!code) code = (await rl.question('\n验证码(6位): ')).trim();
  if (rl) rl.close();
  if (!/^\d{4,8}$/.test(code)) {
    console.error('验证码格式不对');
    process.exit(1);
  }

  const loginParams = commonParams(email);
  loginParams.code = code;
  loginParams.captcha_key = captchaKey;
  loginParams.sign = signParams(loginParams);

  console.log('\n[2/2] 提交验证码（登录/注册）...');
  const loginRes = await postForm(URL_LOGIN, loginParams);
  if (loginRes.code !== 0) {
    console.error('登录失败:', failHint(loginRes));
    console.log(JSON.stringify(loginRes));
    process.exit(1);
  }

  const data = loginRes.data || {};
  const token = data.token_info || {};
  console.log('\n成功');
  console.log('  mid           :', token.mid);
  console.log('  access_token  :', token.access_token);
  console.log('  refresh_token :', token.refresh_token);
  console.log('  expires_in    :', token.expires_in, '秒');
  if (data.is_new) console.log('  本次为新注册账号');

  const result = {
    email,
    is_new: !!data.is_new,
    mid: token.mid,
    access_token: token.access_token,
    refresh_token: token.refresh_token,
    fast_login_token: token.fast_login_token,
    expires_in: token.expires_in,
    cookie_info: data.cookie_info,
    raw: loginRes,
  };
  fs.writeFileSync('bili_token.json', JSON.stringify(result, null, 2));
  console.log('\n已保存到 bili_token.json');
}

if (process.argv.includes('--selftest')) {
  const p = {
    actionKey: 'appkey',
    appkey: APPKEY,
    email: 'test@example.com',
    mobi_app: 'android',
    platform: 'android',
    statistics: '{"appId":1,"platform":3,"version":"6.4.0"}',
    ts: '1700000000',
  };
  console.log(signParams(p));
  process.exit(0);
}

main().catch((e) => {
  console.error('出错:', e.message);
  process.exit(1);
});
