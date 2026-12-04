"use client";

import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "cn";

interface ImageFieldProps {
  file: File | null;
  previewUrl: string | null;
  error: string | null;
  disabled?: boolean;
  onSelect: (file: File) => void;
}

/** Drop zone / file picker for exactly one image with a thumbnail; the parent owns the object URL and revokes it. */
export function ImageField({ file, previewUrl, error, disabled, onSelect }: ImageFieldProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const pick = (list: FileList | null | undefined) => {
    const first = list?.[0];
    if (first) onSelect(first);
  };

  return (
    <div className="space-y-2">
      <span className="text-sm leading-none font-medium">Zdjęcie sprzętu</span>
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          if (!disabled) pick(e.dataTransfer.files);
        }}
        className={cn(
          "flex flex-col items-center gap-3 rounded-lg border-2 border-dashed p-6 text-center text-sm",
          dragging ? "border-[#C7431C] bg-[#FFF2EE]" : "border-border bg-background-light",
          error && "border-destructive",
        )}
      >
        {file && previewUrl ? (
          // eslint-disable-next-line @next/next/no-img-element -- local object URL, next/image cannot optimise it
          <img src={previewUrl} alt="Podgląd zdjęcia" className="max-h-48 rounded-lg object-contain" />
        ) : (
          <p className="text-text-secondary">Przeciągnij zdjęcie tutaj lub wybierz plik (JPEG, PNG, WebP, do 10 MB)</p>
        )}
        <Button type="button" variant="brand-secondary" disabled={disabled} onClick={() => inputRef.current?.click()}>
          {file ? "Zmień zdjęcie" : "Wybierz zdjęcie"}
        </Button>
        <input
          ref={inputRef}
          type="file"
          aria-label="Zdjęcie"
          accept="image/jpeg,image/png,image/webp"
          className="sr-only"
          tabIndex={-1}
          onChange={(e) => {
            pick(e.target.files);
            e.target.value = "";
          }}
        />
        {file ? <p className="text-text-secondary">{file.name}</p> : null}
      </div>
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}
