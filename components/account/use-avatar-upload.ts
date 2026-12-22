"use client";

import { useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { usePathname } from "@/hooks/use-locale-navigation";
import { authClient } from "@/lib/auth/auth-client";
import { toast } from "@/components/ui/toast-notification";
import {
  DEFAULT_PROFILE_DEMO_MODE,
  type DemoModeState,
} from "@/lib/demo-mode-shared";

/**
 * Avatar picker used by the customer profile form on every screen size.
 *
 * The form passes demo mode from its shared profile read, so opening the
 * picker does not require another request.
 */
export function useAvatarUpload(
  locale: string,
  demoMode: DemoModeState = DEFAULT_PROFILE_DEMO_MODE,
  onImageChange?: (image: string) => void,
) {
  const t = useTranslations();
  const pathname = usePathname();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isUploading, setIsUploading] = useState(false);
  const [isRemoving, setIsRemoving] = useState(false);
  const [cropFile, setCropFile] = useState<File | null>(null);
  const mutationInFlight = useRef(false);

  const isProfilePage = pathname === `/${locale}/account/profile`;
  const isProfileDemoMode = isProfilePage && demoMode.enabled;

  const openPicker = () => {
    if (mutationInFlight.current || cropFile) return;
    if (isProfileDemoMode) {
      toast.error(demoMode.message);
      return;
    }
    fileInputRef.current?.click();
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const input = e.target;
    if (mutationInFlight.current || cropFile) {
      input.value = "";
      return;
    }
    if (isProfileDemoMode) {
      toast.error(demoMode.message);
      e.target.value = "";
      return;
    }

    const file = e.target.files?.[0];
    if (!file) return;

    if (!file.type.startsWith("image/")) {
      toast.error(`"${file.name}" is not an image file. Please select an image.`);
      e.target.value = "";
      return;
    }

    setCropFile(file);
    input.value = "";
  };

  const saveProfileImage = async (image: string, failureMessage: string) => {
    const profileRes = await fetch("/api/user/profile", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ image }),
    });
    const profileJson = await profileRes.json().catch(() => null);
    if (!profileRes.ok || !profileJson?.success) {
      throw new Error(profileJson?.error || profileJson?.message || failureMessage);
    }

    await authClient.updateUser({ image }).catch(() => null);

    // Update the held profile without discarding unsaved personal details.
    if (onImageChange) onImageChange(image);
    else window.location.reload();
  };

  const uploadCroppedFile = async (file: File): Promise<boolean> => {
    if (mutationInFlight.current) return false;
    if (isProfileDemoMode) {
      toast.error(demoMode.message);
      return false;
    }
    mutationInFlight.current = true;
    setIsUploading(true);
    try {
      const formData = new FormData();
      formData.append("file", file);
      formData.append("type", "avatar");

      const res = await fetch("/api/upload", {
        method: "POST",
        body: formData,
      });

      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) {
        // Surface the server's exact reason (size limit, disallowed type,
        // storage misconfiguration, …) instead of failing silently.
        const serverError =
          Array.isArray(json?.errors) && json.errors.length > 0
            ? json.errors.join(", ")
            : json?.message;
        throw new Error(
          serverError || `Upload failed for ${file.name}`,
        );
      }

      const uploadedUrl =
        (Array.isArray(json?.data) ? json.data?.[0]?.url : json?.url) ??
        undefined;
      if (!uploadedUrl) {
        throw new Error("Upload succeeded but URL is missing");
      }

      await saveProfileImage(uploadedUrl, "Failed to save the new avatar to your profile");
      setCropFile(null);
      return true;
    } catch (error) {
      console.error("Failed to upload avatar:", error);
      toast.error(
        error instanceof Error && error.message
          ? error.message
          : "Failed to upload avatar",
      );
      return false;
    } finally {
      mutationInFlight.current = false;
      setIsUploading(false);
    }
  };

  const removePhoto = async () => {
    if (mutationInFlight.current || cropFile) return;
    if (isProfileDemoMode) {
      toast.error(demoMode.message);
      return;
    }
    mutationInFlight.current = true;
    setIsRemoving(true);
    try {
      await saveProfileImage("", t("profile.removePhotoError"));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("profile.removePhotoError"));
    } finally {
      mutationInFlight.current = false;
      setIsRemoving(false);
    }
  };

  // The ref is returned as a separate tuple slot rather than a field on the
  // object: bundled together, the react-hooks/refs rule reads every access on
  // that object as a ref read during render.
  return [
    {
      isUploading,
      isRemoving,
      isDisabled: isUploading || isRemoving || isProfileDemoMode || Boolean(cropFile),
      cropFile,
      cancelCrop: () => { if (!mutationInFlight.current) setCropFile(null); },
      removePhoto,
      uploadCroppedFile,
      openPicker,
      handleFileChange,
    },
    fileInputRef,
  ] as const;
}
