import { useCallback, useEffect, useRef, useState } from 'react';
import { ScanLine, VideoOff } from 'lucide-react';
import { ticketValue } from './attendance';

function stop(stream?: MediaStream) {
  stream?.getTracks().forEach((track) => track.stop());
}
function explanation(e: unknown) {
  if (e instanceof DOMException && e.name === 'NotAllowedError')
    return '相机权限被拒绝，请从正式名单手动签到。';
  if (e instanceof DOMException && e.name === 'NotFoundError')
    return '没有找到相机，请从正式名单手动签到。';
  return '相机或识别组件暂不可用，请从正式名单手动签到。';
}

type CameraProps = {
  again: boolean;
  onTicket: (value: string) => void;
  clearResult: () => void;
};
export function Camera({ onTicket, clearResult, again }: CameraProps) {
  const video = useRef<HTMLVideoElement>(null);
  const session = useRef<AbortController | null>(null);
  const [state, setState] = useState<
    'idle' | 'starting' | 'preview' | 'paused'
  >('idle');
  const [message, setMessage] = useState('');
  const stopCamera = useCallback(() => {
    session.current?.abort();
    session.current = null;
    if (video.current) video.current.srcObject = null;
  }, []);
  useEffect(() => {
    function suspend() {
      if (document.hidden) {
        stopCamera();
        setState('idle');
      }
    }
    document.addEventListener('visibilitychange', suspend);
    window.addEventListener('pagehide', stopCamera);
    return () => {
      window.removeEventListener('pagehide', stopCamera);
      document.removeEventListener('visibilitychange', suspend);
      stopCamera();
    };
  }, [stopCamera]);

  function pause() {
    stopCamera();
    setState('paused');
  }
  function found(code: string) {
    pause();
    try {
      onTicket(ticketValue(code));
    } catch (e) {
      setMessage(e instanceof Error ? e.message : '请出示本场个人活动票。');
    }
  }
  async function start() {
    if (session.current) return;
    setMessage('');
    clearResult();
    if (!navigator.mediaDevices?.getUserMedia) {
      setMessage('请在支持相机的 HTTPS 页面扫码，或从正式名单手动签到。');
      return;
    }
    const controller = new AbortController();
    session.current = controller;
    const { signal } = controller;
    setState('starting');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 } },
      });
      // 授权框仍在时也可能离开页面。迟到的流须在挂载前先关闭。
      if (signal.aborted || !video.current) {
        stop(stream);
        return;
      }
      signal.addEventListener('abort', () => stop(stream), { once: true });
      video.current.srcObject = stream;
      await video.current.play();
      signal.throwIfAborted();
      const { readFrame } = await import('./decode');
      signal.throwIfAborted();
      setState('preview');
      const code = await capture(video.current, readFrame, signal);
      if (code && !signal.aborted) found(code);
    } catch (e) {
      if (signal.aborted) return;
      pause();
      setMessage(explanation(e));
    }
  }

  const running = state === 'starting' || state === 'preview';
  return (
    <section className="c-stack camera-box">
      <video
        ref={video}
        muted
        playsInline
        aria-label="签到码取景"
        hidden={!running}
      />
      {running ? (
        <>
          <p role="status">
            {state === 'starting'
              ? '请允许访问相机…'
              : '对准个人活动票上的二维码，识别后会自动暂停。'}
          </p>
          <button className="c-btn" onClick={pause}>
            <VideoOff size={18} />
            关闭相机
          </button>
        </>
      ) : (
        <button className="c-btn solid" onClick={start}>
          <ScanLine size={20} />
          {state === 'paused' || again ? '下一位' : '开始扫码'}
        </button>
      )}
      {message && <p role="alert">{message}</p>}
    </section>
  );
}

function capture(
  video: HTMLVideoElement,
  read: (video: HTMLVideoElement, canvas: HTMLCanvasElement) => string | null,
  signal: AbortSignal,
) {
  const canvas = document.createElement('canvas');
  return new Promise<string | null>((resolve, reject) => {
    let timer: number;
    signal.addEventListener(
      'abort',
      () => {
        window.clearTimeout(timer);
        resolve(null);
      },
      { once: true },
    );
    function tick() {
      if (signal.aborted) return;
      try {
        const code = read(video, canvas);
        if (code) return resolve(code);
        timer = window.setTimeout(tick, 180);
      } catch (e) {
        reject(e);
      }
    }
    tick();
  });
}
