import { useId, useRef, useState } from 'react';
import { Link, Navigate, useLocation, useSearchParams } from 'react-router-dom';
import {
  ActionButton,
  ActionForm,
  QueryNotice,
} from '@/components/RequestControls';
import { useAccount } from '@/context/AccountContext';
import { HostedActivities } from '@/components/HostedActivities';
import { accountApi, safeDestination } from '@/services/accountApi';
import { ApiError } from '@/services/httpApi';
import {
  displayedNickname,
  nicknameOf,
  rules,
  usernameOf,
  validateNickname,
  validPassword,
  type Account,
} from '@/types/account';

const fields = {
  username: [
    '用户名',
    'username',
    '4～20 位英文字母、数字或下划线，不区分大小写。',
  ],
  nickname: ['昵称', 'nickname', '1～20 个可见字符，可以和同学重名。'],
  password: ['密码', 'current-password', ''],
  registerPassword: ['密码', 'new-password', rules.password],
  currentPassword: ['当前密码', 'current-password', ''],
  newPassword: ['新密码', 'new-password', rules.password],
  confirmPassword: ['确认密码', 'new-password', ''],
} as const;
type Field = keyof typeof fields;
type Mode = 'login' | 'register' | 'nickname' | 'password';
const forms: Record<Mode, Field[]> = {
  login: ['username', 'password'],
  register: ['username', 'nickname', 'registerPassword', 'confirmPassword'],
  nickname: ['nickname'],
  password: ['currentPassword', 'newPassword', 'confirmPassword'],
};
const labels = {
  login: '登录',
  register: '创建账号',
  nickname: '保存昵称',
  password: '确认修改密码',
};

function validate(field: Field, value: string, data: FormData) {
  if (field === 'username') return usernameOf(value) ? '' : rules.username;
  if (field === 'nickname') return validateNickname(value).error;
  if (field === 'confirmPassword') return confirm(value, data);
  if (field === 'newPassword' && value === data.get('currentPassword'))
    return '新密码不能与当前密码相同。';
  return validPassword(value) ? '' : rules.password;
}

function confirm(value: string, data: FormData) {
  return value === (data.get('registerPassword') ?? data.get('newPassword'))
    ? ''
    : rules.confirmPassword;
}

function save(mode: Mode, data: FormData) {
  const get = (name: Field) => String(data.get(name) ?? '');
  switch (mode) {
    case 'login':
      return accountApi.login(get('username'), get('password'));
    case 'register':
      return accountApi.register(
        get('username'),
        get('nickname'),
        get('registerPassword'),
      );
    case 'nickname':
      return accountApi.rename(get('nickname'));
    case 'password':
      return accountApi.changePassword(
        get('currentPassword'),
        get('newPassword'),
      );
  }
}

function AccountForm({ mode, done }: { mode: Mode; done?: () => void }) {
  const { account, change, saving } = useAccount();
  const ref = useRef<HTMLDivElement>(null);
  const id = useId();
  const [issue, setIssue] = useState<Field | null>(null);

  function fail(field: Field, message: string): never {
    setIssue(field);
    ref.current
      ?.querySelector<HTMLInputElement>('input[name="' + field + '"]')
      ?.focus();
    throw new Error(message);
  }

  async function submit(data: FormData) {
    setIssue(null);
    for (const name of forms[mode]) {
      const message = validate(name, String(data.get(name) ?? ''), data);
      if (message) fail(name, message);
    }
    try {
      await change(() => save(mode, data), done);
    } catch (error) {
      handleFailure(error);
    }
  }

  function handleFailure(error: unknown): never {
    if (error instanceof ApiError && error.code === 'USERNAME_TAKEN')
      fail('username', error.message);
    if (error instanceof ApiError && error.code === 'INVALID_CREDENTIALS')
      fail(
        mode === 'password' ? 'currentPassword' : 'password',
        mode === 'password' ? '当前密码不正确。' : error.message,
      );
    throw error;
  }

  return (
    <div ref={ref}>
      <ActionForm
        disabled={saving}
        submitLabel={labels[mode]}
        onSave={submit}
        errorId={id + '-error'}
      >
        {forms[mode].map((name) => {
          const [label, autocomplete, hint] = fields[name];
          const help = mode === 'login' ? '' : hint;
          const fieldId = id + name;
          return (
            <div className="field" key={name}>
              <label htmlFor={fieldId}>{label}</label>
              <input
                id={fieldId}
                readOnly={saving}
                name={name}
                aria-required="true"
                autoComplete={autocomplete}
                type={autocomplete.includes('password') ? 'password' : 'text'}
                spellCheck={false}
                autoCapitalize="none"
                defaultValue={
                  name === 'nickname' && account
                    ? displayedNickname(account.nickname)
                    : undefined
                }
                aria-invalid={issue === name}
                aria-describedby={
                  issue === name
                    ? id + '-error'
                    : help
                      ? fieldId + '-hint'
                      : undefined
                }
              />
              {help && (
                <p className="field-hint" id={fieldId + '-hint'}>
                  {help}
                </p>
              )}
            </div>
          );
        })}
      </ActionForm>
    </div>
  );
}

function SessionNotice() {
  const { status, refresh } = useAccount();
  return status === 'failed' ? (
    <QueryNotice
      message="无法确认登录状态，请检查网络。"
      failed
      retry={refresh}
    />
  ) : (
    <QueryNotice message="正在确认登录状态…" />
  );
}

function accessDestination(params: URLSearchParams) {
  const origin = params.get('next');
  const next =
    origin &&
    /^\/organizer(?:\/new|\/[a-zA-Z0-9][a-zA-Z0-9_-]*(?:\/(?:edit|scan|report))?)?$/.test(
      origin,
    )
      ? origin
      : safeDestination(origin);
  const continuation = origin ? '?next=' + encodeURIComponent(next) : '';
  return { next, continuation };
}

export function AccessPage({ register = false }: { register?: boolean }) {
  const [params] = useSearchParams();
  const { account, status } = useAccount();
  const { next, continuation } = accessDestination(params);
  const mode = register ? 'register' : 'login';
  if (status !== 'ready') return <SessionNotice />;
  if (account) return <Navigate replace to={next} />;
  return (
    <section className="account-sheet" aria-labelledby="access-title">
      <div className="account-aside">
        <img
          src={import.meta.env.BASE_URL + 'covers/lecture.svg'}
          alt=""
          width="640"
          height="360"
        />
        <div>
          <h2>校园活动大厅</h2>
          <p>查看近期活动，确认时间和集合地点。</p>
          <Link to="/">浏览公开活动</Link>
        </div>
      </div>
      <div className="access-fields">
        <h1 id="access-title">{register ? '注册账号' : '登录'}</h1>
        {!register && params.get('changed') === '1' && (
          <p role="status">密码已更新，请重新登录。</p>
        )}
        <AccountForm key={mode} mode={mode} />
        {register ? (
          <p>
            已有账号？ <Link to={'/login' + continuation}>去登录</Link>
          </p>
        ) : (
          <p>
            还没有账号？ <Link to={'/register' + continuation}>注册账号</Link>
          </p>
        )}
      </div>
    </section>
  );
}

const features = ['我的活动', '收藏', '消息', '到场足迹', '发起管理'];
function PersonalEntries() {
  const [selected, setSelected] = useState(features[0]);
  return (
    <section className="personal-entries" aria-labelledby="entry-title">
      <h2 id="entry-title">我的校园活动</h2>
      <div className="entry-links">
        {features.map((item) => (
          <button
            type="button"
            key={item}
            aria-pressed={selected === item}
            onClick={() => setSelected(item)}
          >
            {item}
          </button>
        ))}
      </div>
      {selected === '我的活动' ? (
        <div className="control-group">
          <Link to="/schedule">查看我的日程</Link>
          <Link to="/records">报名历史</Link>
        </div>
      ) : selected === '到场足迹' ? (
        <Link to="/records?view=visits">查看到场足迹</Link>
      ) : selected === '消息' ? (
        <Link to="/schedule?view=inbox">查看站内通知</Link>
      ) : selected === '发起管理' ? (
        <HostedActivities />
      ) : selected === '收藏' ? (
        <Link to="/?view=bookmarks">查看我的收藏</Link>
      ) : (
        <p role="status">
          {selected}暂未开放。<Link to="/">浏览活动大厅</Link>
        </p>
      )}
    </section>
  );
}

function AccountName({ account }: { account: Account }) {
  // 登录与刷新只读取资料，不能替用户保存占位文字或自动改掉历史昵称。
  return (
    <div className="identity-name">
      <strong>{displayedNickname(account.nickname) || '昵称暂不可见'}</strong>
      <p>@{account.username}</p>
      {!nicknameOf(account.nickname) && (
        <p role="status">请修改昵称，方便同学认出你。</p>
      )}
    </div>
  );
}

function Profile({
  account,
  depart,
}: {
  account: Account;
  depart: (path: string) => void;
}) {
  const { change, saving } = useAccount();
  const [edit, setEdit] = useState<'nickname' | 'password' | null>(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function leave() {
    setError('');
    setBusy(true);
    try {
      await change(accountApi.logout, () => depart('/'));
    } catch {
      setError('未能确认退出，请检查网络后重试。');
    } finally {
      setBusy(false);
    }
  }
  function finish() {
    if (edit === 'password') depart('/login?changed=1');
    else {
      setMessage('昵称已更新。');
      setEdit(null);
    }
  }
  return (
    <div className="profile-layout">
      <section className="identity-panel">
        <h1>个人中心</h1>
        <AccountName account={account} />
        <ActionButton busy={busy} disabled={saving} onClick={leave}>
          退出登录
        </ActionButton>
        {saving && !busy && (
          <p role="status">
            {edit === 'nickname'
              ? '正在保存昵称，请稍后再退出。'
              : '正在修改密码，请稍后再退出。'}
          </p>
        )}
        {error && <p role="alert">{error}</p>}
      </section>
      <div className="profile-main">
        <PersonalEntries />
        <section className="settings" aria-labelledby="settings-title">
          <h2 id="settings-title">账号设置</h2>
          {!edit && (
            <div className="entry-links">
              <ActionButton
                disabled={saving}
                onClick={() => setEdit('nickname')}
              >
                修改昵称
              </ActionButton>
              <ActionButton
                disabled={saving}
                onClick={() => setEdit('password')}
              >
                修改密码
              </ActionButton>
            </div>
          )}
          {edit && (
            <>
              {edit === 'password' && (
                <p>修改密码后，所有设备都需要重新登录。</p>
              )}
              <AccountForm key={edit} mode={edit} done={finish} />
              <ActionButton
                disabled={saving}
                onClick={() => {
                  setEdit(null);
                  setMessage('');
                }}
              >
                取消
              </ActionButton>
            </>
          )}
          {!edit && message && <p role="status">{message}</p>}
        </section>
      </div>
    </div>
  );
}

export function ProfilePage() {
  const { account, status } = useAccount();
  const { pathname, search } = useLocation();
  const [destination, setDestination] = useState<string>();
  if (destination) return <Navigate replace to={destination} />;
  if (status !== 'ready') return <SessionNotice />;
  if (!account)
    return (
      <Navigate
        replace
        to={'/login?next=' + encodeURIComponent(pathname + search)}
      />
    );
  return <Profile key={account.id} account={account} depart={setDestination} />;
}
