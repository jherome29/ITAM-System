'use client';

import { useEffect, useEffectEvent, useRef, useState } from 'react';
import type { IScannerControls } from '@zxing/browser';
import { ScanBarcode } from 'lucide-react';
import { buttonClass } from '@/components/ui/buttons';
import { Notice } from '@/components/ui/Notice';

export function InventoryTagCamera({ onScan, disabled = false, large = false }: Readonly<{
  onScan: (tag: string) => void;
  disabled?: boolean;
  /** Full-width, full-size button: the main action of the Barcode Scanner page. */
  large?: boolean;
}>) {
  const [cameraOn, setCameraOn] = useState(false);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  const video = useRef<HTMLVideoElement>(null);
  const reportScan = useEffectEvent((tag: string) => {
    setCameraOn(false);
    onScan(tag);
  });

  useEffect(() => {
    const preview = video.current;
    if (!cameraOn || disabled || !preview) return;
    let active = true;
    let stream: MediaStream | undefined;
    let controls: IScannerControls | undefined;
    const stop = () => {
      active = false;
      controls?.stop();
      stream?.getTracks().forEach((track) => track.stop());
      preview.srcObject = null;
    };

    const start = async () => {
      try {
        const { BrowserMultiFormatReader } = await import('@zxing/browser');
        if (!active) return;
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' } },
          audio: false,
        });
        if (!active) { stop(); return; }
        const reader = new BrowserMultiFormatReader();
        controls = await reader.decodeFromStream(stream, preview, (decoded) => {
          if (!active || !decoded) return;
          stop();
          reportScan(decoded.getText());
        });
        if (active) setReady(true);
        else controls.stop();
      } catch (err) {
        if (!active) return;
        stop();
        setCameraOn(false);
        setError(err instanceof Error && err.name === 'NotAllowedError'
          ? 'Camera permission was denied. You can enter the tag manually.'
          : 'Could not start a camera. Check that it is connected and available.');
      }
    };
    void start();
    return stop;
  }, [cameraOn, disabled]);

  const toggle = () => {
    setError('');
    if (cameraOn) { setCameraOn(false); return; }
    if (!navigator.mediaDevices?.getUserMedia) {
      setError('Camera access needs a supported browser on localhost or HTTPS. Enter the tag manually.');
      return;
    }
    setReady(false);
    setCameraOn(true);
  };

  return (
    <div className="space-y-2">
      <button type="button" disabled={disabled} onClick={toggle} className={large ? `${buttonClass({ variant: 'primary' })} w-full` : buttonClass({ variant: 'secondary', size: 'sm' })}>
        <ScanBarcode size={large ? 20 : 16} aria-hidden="true" />
        {cameraOn ? 'Stop camera' : 'Scan with camera'}
      </button>
      {cameraOn && !disabled && (
        <>
          <video ref={video} autoPlay muted playsInline aria-label="Inventory tag camera preview" className="aspect-[4/3] w-full rounded-lg bg-slate-950 object-contain sm:aspect-video" />
          <p role="status" className="text-sm text-slate-600">{ready ? 'Center the tag in the camera view.' : 'Starting camera…'}</p>
        </>
      )}
      {error && <Notice tone="red">{error}</Notice>}
    </div>
  );
}
