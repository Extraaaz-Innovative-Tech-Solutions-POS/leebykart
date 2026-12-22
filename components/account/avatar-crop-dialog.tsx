"use client";

import { useEffect, useRef, useState, type PointerEvent } from "react";
import { useTranslations } from "next-intl";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter,
  DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import {
  clampCropPosition, createAvatarCropFile, getAvatarCrop,
  type CropPosition,
} from "@/lib/media-upload/avatar-crop";

interface AvatarCropDialogProps {
  file: File;
  isUploading: boolean;
  onCancel: () => void;
  onConfirm: (file: File) => Promise<boolean>;
}

export function AvatarCropDialog({ file, isUploading, onCancel, onConfirm }: AvatarCropDialogProps) {
  const t = useTranslations();
  const [source, setSource] = useState<{ url: string; image: HTMLImageElement } | null>(null);
  const [zoom, setZoom] = useState(1);
  const [position, setPosition] = useState<CropPosition>({ x: 0.5, y: 0.5 });
  const [isPreparing, setIsPreparing] = useState(false);
  const [error, setError] = useState<"load" | "export" | null>(null);
  const drag = useRef<{ pointerId: number; x: number; y: number; position: CropPosition } | null>(null);
  const busy = isUploading || isPreparing;

  useEffect(() => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    let active = true;
    image.onload = () => {
      if (!active) return;
      if (!image.naturalWidth || !image.naturalHeight) setError("load");
      else setSource({ url, image });
    };
    image.onerror = () => { if (active) setError("load"); };
    image.src = url;
    return () => {
      active = false;
      image.onload = null;
      image.onerror = null;
      URL.revokeObjectURL(url);
    };
  }, [file]);

  const crop = source
    ? getAvatarCrop(source.image.naturalWidth, source.image.naturalHeight, zoom, position)
    : null;

  const move = (start: CropPosition, dx: number, dy: number) => {
    if (!source || !crop) return;
    const overflowX = source.image.naturalWidth - crop.size;
    const overflowY = source.image.naturalHeight - crop.size;
    setPosition({
      x: overflowX > 0 ? clampCropPosition(start.x + dx / overflowX) : 0.5,
      y: overflowY > 0 ? clampCropPosition(start.y + dy / overflowY) : 0.5,
    });
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const start = drag.current;
    if (!start || start.pointerId !== event.pointerId || !crop || busy) return;
    const width = event.currentTarget.getBoundingClientRect().width;
    if (!width) return;
    move(start.position, (start.x - event.clientX) * crop.size / width, (start.y - event.clientY) * crop.size / width);
  };

  const save = async () => {
    if (!source || !crop || busy) return;
    setIsPreparing(true);
    setError(null);
    try {
      const croppedFile = await createAvatarCropFile(source.image, crop, file.name);
      await onConfirm(croppedFile);
    } catch {
      setError("export");
    } finally {
      setIsPreparing(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) onCancel(); }}>
      <DialogContent
        className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-md"
        showCloseButton={!busy}
        onEscapeKeyDown={(event) => { if (busy) event.preventDefault(); }}
        onPointerDownOutside={(event) => { if (busy) event.preventDefault(); }}
      >
        <DialogHeader>
          <DialogTitle>{t("profile.cropTitle")}</DialogTitle>
          <DialogDescription>{t("profile.cropDescription")}</DialogDescription>
        </DialogHeader>
        <div
          role="group"
          aria-label={t("profile.cropPreview")}
          aria-describedby="avatar-crop-instructions"
          aria-busy={!source && !error}
          tabIndex={source && !busy ? 0 : -1}
          className="relative aspect-square w-full touch-none overflow-hidden rounded-xl border bg-muted outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-grab active:cursor-grabbing"
          onPointerDown={(event) => {
            if (!source || busy || event.isPrimary === false || drag.current || (event.pointerType === "mouse" && event.button !== 0)) return;
            event.preventDefault();
            event.currentTarget.focus();
            event.currentTarget.setPointerCapture(event.pointerId);
            drag.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, position };
          }}
          onPointerMove={onPointerMove}
          onPointerUp={(event) => { if (drag.current?.pointerId === event.pointerId) drag.current = null; }}
          onPointerCancel={(event) => { if (drag.current?.pointerId === event.pointerId) drag.current = null; }}
          onLostPointerCapture={(event) => { if (drag.current?.pointerId === event.pointerId) drag.current = null; }}
          onKeyDown={(event) => {
            if (!crop || busy) return;
            const step = crop.size / (event.shiftKey ? 10 : 50);
            const delta: Record<string, [number, number]> = {
              ArrowLeft: [step, 0], ArrowRight: [-step, 0],
              ArrowUp: [0, step], ArrowDown: [0, -step],
            };
            if (!delta[event.key]) return;
            event.preventDefault();
            move(position, ...delta[event.key]);
          }}
        >
          {source && crop ? (
            <>
              {/* A local blob preview must retain its natural pixels for the crop. */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={source.url}
                alt=""
                draggable={false}
                className="pointer-events-none absolute max-w-none select-none"
                style={{
                  width: `${source.image.naturalWidth / crop.size * 100}%`,
                  height: `${source.image.naturalHeight / crop.size * 100}%`,
                  left: `${-crop.x / crop.size * 100}%`,
                  top: `${-crop.y / crop.size * 100}%`,
                }}
              />
              <div aria-hidden className="pointer-events-none absolute inset-0 rounded-full border-2 border-white/80 shadow-[0_0_0_100px_rgba(0,0,0,0.25)]" />
            </>
          ) : (
            <div className="absolute inset-0 flex items-center justify-center">
              {!error && <Loader2 className="size-6 animate-spin text-muted-foreground" aria-hidden />}
            </div>
          )}
        </div>
        <p id="avatar-crop-instructions" className="text-xs text-muted-foreground">{t("profile.cropInstructions")}</p>
        <div className="space-y-2">
          <label htmlFor="avatar-crop-zoom" className="flex justify-between text-sm font-medium">
            {t("profile.cropZoom")} <span className="tabular-nums text-muted-foreground">{Math.round(zoom * 100)}%</span>
          </label>
          <input
            id="avatar-crop-zoom" type="range" min="1" max="3" step="0.01"
            value={zoom} disabled={!source || busy}
            onChange={(event) => { drag.current = null; setZoom(Number(event.target.value)); }}
            className="h-6 w-full cursor-pointer accent-primary"
          />
        </div>
        {error && <p role="alert" className="text-sm text-destructive">{t(error === "load" ? "profile.cropLoadError" : "profile.cropExportError")}</p>}
        <DialogFooter>
          <Button type="button" variant="outline" disabled={busy} onClick={onCancel}>{t("common.cancel")}</Button>
          <Button type="button" disabled={!source || busy} aria-busy={busy} onClick={save}>
            {busy && <Loader2 className="size-4 animate-spin" aria-hidden />}
            {t("profile.cropSave")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
