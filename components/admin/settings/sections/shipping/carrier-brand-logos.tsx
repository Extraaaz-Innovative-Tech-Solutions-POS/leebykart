import Image from "next/image";
import { cn } from "@/lib/utils";

type LogoProps = { className?: string };

/**
 * A white tile for a mark drawn on a transparent background, so it keeps its
 * own colours and still reads in dark mode.
 */
function LogoTile({
  src,
  alt,
  className,
}: {
  src: string;
  alt: string;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border bg-white p-1",
        className,
      )}
    >
      <Image
        src={src}
        alt={alt}
        width={40}
        height={40}
        className="h-full w-full object-contain"
      />
    </div>
  );
}

/** Shippo's hippo mark, from goshippo.com. */
export function ShippoLogo({ className }: LogoProps) {
  return (
    <LogoTile src="/images/shipping/shippo.png" alt="Shippo" className={className} />
  );
}

/** Shiprocket's app icon, which carries its own purple tile. */
export function ShiprocketLogo({ className }: LogoProps) {
  return (
    <Image
      src="/images/shipping/shiprocket.png"
      alt="Shiprocket"
      width={40}
      height={40}
      className={cn("h-10 w-10 shrink-0 rounded-lg object-cover", className)}
    />
  );
}

/** Steadfast's tick mark, from steadfast.com.bd. */
export function SteadfastLogo({ className }: LogoProps) {
  return (
    <LogoTile
      src="/images/shipping/steadfast.png"
      alt="Steadfast"
      className={className}
    />
  );
}
