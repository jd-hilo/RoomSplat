import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { RotateCcw, Video, Square } from 'lucide-react';

interface RecorderProps {
  onCapture: (blob: Blob | null) => void;
}

const maxSeconds = 90;

export function Recorder({ onCapture }: RecorderProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const [permissionError, setPermissionError] = useState('');
  const [isRecording, setIsRecording] = useState(false);
  const [seconds, setSeconds] = useState(0);

  useEffect(() => () => stopStream(), []);

  useEffect(() => {
    if (!isRecording) return;
    const timer = window.setInterval(() => {
      setSeconds((value) => {
        if (value + 1 >= maxSeconds) stopRecording();
        return value + 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [isRecording]);

  async function startCamera() {
    setPermissionError('');
    onCapture(null);
    if (!window.isSecureContext) {
      setPermissionError('Camera access requires HTTPS on phones. Reopen this scan from the HTTPS QR URL, then accept the browser certificate warning if prompted.');
      return null;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      setPermissionError('This browser does not expose camera recording here. Try Safari or Chrome, or use the upload tab.');
      return null;
    }
    try {
      const stream = await getCameraStream();
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      return stream;
    } catch (error) {
      const name = error instanceof DOMException ? error.name : '';
      if (name === 'NotAllowedError') {
        setPermissionError('Camera permission is blocked for this site. In your phone browser, open site settings for this page, allow Camera, then reload the QR URL.');
      } else if (name === 'NotFoundError') {
        setPermissionError('No camera was found on this device. Use the upload tab to submit an existing video.');
      } else if (name === 'NotReadableError') {
        setPermissionError('The camera is already in use by another app or browser tab. Close other camera apps, then try again.');
      } else {
        setPermissionError('Camera is unavailable in this browser session. Reload the HTTPS QR URL or use the upload tab.');
      }
      return null;
    }
  }

  async function startRecording() {
    const stream = streamRef.current || await startCamera();
    if (!stream) return;
    chunksRef.current = [];
    try {
      const mimeType = getSupportedMimeType();
      const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      recorderRef.current = recorder;
      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) chunksRef.current.push(event.data);
      };
      recorder.onerror = () => {
        setPermissionError('Recording failed in this browser. Try Safari or Chrome, or use the upload tab.');
        stopRecording();
      };
      recorder.onstop = () => {
        const type = recorder.mimeType || mimeType || 'video/webm';
        onCapture(new Blob(chunksRef.current, { type }));
        stopStream();
      };
      recorder.start();
      setSeconds(0);
      setIsRecording(true);
    } catch {
      setPermissionError('This browser allowed camera preview but would not start video recording. Try Safari or Chrome, or use the upload tab.');
      stopStream();
    }
  }

  function stopRecording() {
    const recorder = recorderRef.current;
    if (recorder && recorder.state !== 'inactive') recorder.stop();
    setIsRecording(false);
  }

  function retake() {
    onCapture(null);
    setSeconds(0);
    void startCamera();
  }

  function stopStream() {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
  }

  return (
    <section className="grid gap-4 rounded-lg border bg-muted/35 p-4">
      <video ref={videoRef} className="aspect-video w-full rounded-md border bg-zinc-950 object-contain shadow-sm" muted playsInline />
      <div className="grid gap-2">
        <div className="flex items-center justify-between gap-3 text-sm">
          <p className="text-muted-foreground">Walk slowly. Pan smoothly. Cover every corner. Aim for 15-60 seconds.</p>
          <strong className="rounded-md border bg-background px-2 py-1 font-mono text-xs">{formatSeconds(seconds)}</strong>
        </div>
        <Progress value={(seconds / maxSeconds) * 100} />
      </div>
      {permissionError && (
        <div className="rounded-md border border-destructive/25 bg-red-50 px-4 py-3 text-sm text-destructive">
          {permissionError}
        </div>
      )}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        {!isRecording ? (
          <Button onClick={() => void startRecording()}>
            <Video />
            Record
          </Button>
        ) : (
          <Button variant="destructive" onClick={stopRecording}>
            <Square />
            Stop
          </Button>
        )}
        <Button variant="outline" onClick={retake}>
          <RotateCcw />
          Retake
        </Button>
      </div>
    </section>
  );
}

async function getCameraStream() {
  try {
    return await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' } },
      audio: false
    });
  } catch (error) {
    const name = error instanceof DOMException ? error.name : '';
    if (name !== 'OverconstrainedError' && name !== 'NotFoundError') throw error;
    return navigator.mediaDevices.getUserMedia({ video: true, audio: false });
  }
}

function getSupportedMimeType() {
  const candidates = [
    'video/mp4;codecs=h264',
    'video/mp4',
    'video/webm;codecs=vp9',
    'video/webm;codecs=vp8',
    'video/webm'
  ];
  return candidates.find((type) => MediaRecorder.isTypeSupported(type)) || '';
}

function formatSeconds(total: number) {
  const minutes = Math.floor(total / 60).toString().padStart(2, '0');
  const seconds = (total % 60).toString().padStart(2, '0');
  return `${minutes}:${seconds}`;
}
