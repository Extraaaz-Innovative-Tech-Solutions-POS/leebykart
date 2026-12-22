"use client";

import { useRef, useState } from "react";
import { FileText, Loader2, Upload, X } from "lucide-react";
import { toast } from "@/components/ui/toast-notification";
import { cn } from "@/lib/utils";
import {
  AFFILIATE_TAX_DOCUMENT_ACCEPT,
  AFFILIATE_TAX_DOCUMENT_MAX_SIZE_MB,
} from "@/lib/affiliate/tax-documents";

const MAX_SIZE_BYTES = AFFILIATE_TAX_DOCUMENT_MAX_SIZE_MB * 1024 * 1024;

interface AffiliateTaxDocumentUploadFieldProps {
  label: string;
  hint?: string;
  uploadingLabel: string;
  uploadLabel: string;
  tooLargeMessage: string;
  uploadFailedMessage: string;
  /** Private storage key of the uploaded file, or "" when nothing yet. */
  value: string;
  onChange: (key: string) => void;
  disabled?: boolean;
}

/**
 * Single-file uploader for an affiliate's own tax/KYC document (P4-2).
 * Mirrors components/vendor/document-upload-field.tsx — same shape, pointed
 * at the affiliate's self-service upload route instead of the vendor
 * registration one. Documents are stored privately; the value handed to
 * `onChange` is a storage key, never a URL.
 */
export function AffiliateTaxDocumentUploadField({
  label,
  hint,
  uploadingLabel,
  uploadLabel,
  tooLargeMessage,
  uploadFailedMessage,
  value,
  onChange,
  disabled,
}: AffiliateTaxDocumentUploadFieldProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [isUploading, setIsUploading] = useState(false);
  const [fileName, setFileName] = useState("");

  const handleFile = async (file: File) => {
    if (file.size > MAX_SIZE_BYTES) {
      toast.error(tooLargeMessage);
      return;
    }

    setIsUploading(true);
    try {
      const body = new FormData();
      body.append("file", file);

      const res = await fetch("/api/affiliate/tax-document", { method: "POST", body });
      const result = await res.json();

      if (!res.ok || !result.success || !result.data?.key) {
        toast.error(result.message || uploadFailedMessage);
        return;
      }

      onChange(result.data.key);
      setFileName(file.name);
    } catch {
      toast.error(uploadFailedMessage);
    } finally {
      setIsUploading(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  };

  const handleRemove = () => {
    onChange("");
    setFileName("");
    if (inputRef.current) inputRef.current.value = "";
  };

  return (
    <div className="space-y-1.5">
      <label className="text-sm font-medium text-foreground">{label}</label>

      {value ? (
        <div className="flex items-center gap-2 rounded-xl border border-border bg-muted/40 px-3 py-2.5">
          <FileText className="h-4 w-4 shrink-0 text-primary" />
          <span className="min-w-0 flex-1 truncate text-sm text-foreground">
            {fileName || label}
          </span>
          <button
            type="button"
            onClick={handleRemove}
            disabled={disabled}
            aria-label={label}
            className="shrink-0 rounded-md p-1 text-muted-foreground transition-colors hover:bg-background hover:text-foreground disabled:opacity-50"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          disabled={disabled || isUploading}
          className={cn(
            "flex min-h-24 w-full flex-col items-center justify-center gap-1.5 rounded-xl border-[1.5px] border-dashed border-border bg-muted/30 px-3 py-4 text-sm transition-colors",
            "hover:border-primary/50 hover:bg-muted/50",
            "disabled:cursor-not-allowed disabled:opacity-60",
          )}
        >
          <span className="flex items-center gap-2 font-medium text-store-link">
            {isUploading ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                {uploadingLabel}
              </>
            ) : (
              <>
                <Upload className="h-4 w-4" />
                {uploadLabel}
              </>
            )}
          </span>
          {hint ? <span className="text-xs text-muted-foreground">{hint}</span> : null}
        </button>
      )}

      <input
        ref={inputRef}
        type="file"
        accept={AFFILIATE_TAX_DOCUMENT_ACCEPT}
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) handleFile(file);
        }}
      />
    </div>
  );
}
