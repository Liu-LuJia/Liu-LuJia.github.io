export {};

const api = 'https://blog-api.liulujia.workers.dev';
const key = 'blog-author-display-v2';
const login = document.querySelector<HTMLFormElement>('#author-login');
const notice = document.querySelector<HTMLElement>('#author-notice');
const tools = document.querySelector<HTMLElement>('#author-tools');
let menu = document.querySelector<HTMLElement>('[data-author-menu]');
let refreshNumber = 0;
let timer: ReturnType<typeof setTimeout>;

function render(active: boolean, message: string) {
  if (notice) notice.textContent = message;
  if (tools) tools.hidden = !active;
  if (login) login.hidden = active;
  if (!menu) return;
  if (menu.hidden === !active && menu.childElementCount === Number(active)) return;
  menu.replaceChildren();
  if (active) {
    const link = document.createElement('a');
    const post = menu.dataset.post;
    link.href = api+'/v2/author'+(post ? '?post='+encodeURIComponent(post) : '');
    link.title = post ? '编辑文章' : '文章管理';
    link.setAttribute('aria-label',link.title);
    link.className = 'icon-button';
    const shape = post ? 'm4 16-1 5 5-1L20 8l-4-4L4 16Zm10-10 4 4' : 'M9 5h11M9 12h11M9 19h11M4 5h.1M4 12h.1M4 19h.1';
    link.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="'+shape+'"/></svg>';
    menu.append(link);
  }
  menu.hidden = !active;
}

async function fetchDisplayStatus(display: string) {
  const response = await fetch(api+'/v2/display', {
    method:'POST', body:display, credentials:'omit', cache:'no-store',
    redirect:'error', signal:AbortSignal.timeout(10000)
  });
  if (!response.ok) throw new Error('unavailable');
  const data = await response.json();
  if (typeof data.active !== 'boolean' || (data.active && !Number.isFinite(data.expiresAt))) throw new Error('invalid');
  return data as {active:boolean; expiresAt:number|null};
}

let pending: {display:string; result:ReturnType<typeof fetchDisplayStatus>} | undefined;
function statusFor(display:string) {
  if(pending?.display===display)return pending.result;
  const result=fetchDisplayStatus(display).finally(()=>{if(pending?.result===result)pending=undefined;});
  pending={display,result};
  return result;
}

// Only the presentation of the author link is reused during in-document navigation.
let verifiedMenu: {display:string; until:number} | undefined;
async function refresh() {
  verifiedMenu=undefined;
  const number = ++refreshNumber;
  clearTimeout(timer);
  try {
    const display = localStorage.getItem(key);
    if (!display) { render(false,'使用 GitHub 作者账号登录。'); return; }
    const data = await statusFor(display);
    if (number !== refreshNumber) return;
    const left = (data.expiresAt ?? 0) - Date.now();
    const active = data.active && left > 0;
    if(active)verifiedMenu={display,until:Math.min(data.expiresAt!,Date.now()+15000)};
    render(active,active ? 'Liu-LuJia · 作者' : '使用 GitHub 作者账号登录。');
    if (active && !document.hidden) timer = setTimeout(() => void refresh(),Math.min(left,60000));
  } catch {
    if (number === refreshNumber) render(false,'暂时无法确认作者状态，请稍后重试。');
  }
}

login?.addEventListener('submit', async event => {
  event.preventDefault();
  const button = login.querySelector('button')!;
  if (button.disabled) return;
  button.disabled = true;
  try {
    const display = crypto.randomUUID();
    if (notice) notice.textContent = '正在连接认证服务…';
    localStorage.setItem(key,display);
    login.querySelector<HTMLInputElement>('[name="display"]')!.value = display;
    login.submit();
  } catch {
    if (notice) notice.textContent = '无法开始登录，请检查认证服务和浏览器站点存储后重试。';
  } finally { button.disabled = false; }
});

void refresh();
document.addEventListener('astro:after-swap',()=>{
  menu=document.querySelector<HTMLElement>('[data-author-menu]');
  try{
    if(verifiedMenu && verifiedMenu.until>Date.now() && verifiedMenu.display===localStorage.getItem(key)){
      render(true,'Liu-LuJia · 作者');return;
    }
  }catch{}
  void refresh();
});
window.addEventListener('pageshow',event => { if (event.persisted) void refresh(); });
window.addEventListener('storage',event => { if (event.key === key || event.key === null) void refresh(); });
document.addEventListener('visibilitychange',() => { if (document.hidden) clearTimeout(timer); else void refresh(); });
