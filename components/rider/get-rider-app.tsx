import { ExternalLink, Smartphone } from "lucide-react";
import QRCode from "qrcode";
import { Button } from "@/components/ui/button";
import type { RiderWebWords } from "@/lib/delivery/web-words";
import type { RiderDoor } from "./rider-door";

/** The QR code of a URL as an SVG path on a one-unit grid (dark modules only), or null when it cannot be encoded. */
function qrPath(value: string): { path: string; size: number } | null {
  try {
    const { size, data } = QRCode.create(value, { errorCorrectionLevel: "M" }).modules;
    const margin = 2;
    let path = "";
    for (let row = 0; row < size; row += 1) {
      for (let col = 0; col < size; col += 1) {
        if (data[row * size + col]) path += `M${col + margin} ${row + margin}h1v1h-1z`;
      }
    }
    return { path, size: size + margin * 2 };
  } catch {
    return null;
  }
}

function StoreQr({ url, label }: { url: string; label: string }) {
  const code = qrPath(url);
  if (!code) return null;
  return (
    // A white tile in both themes: a code needs dark modules on a light ground to scan.
    <svg
      role="img"
      aria-label={label}
      viewBox={`0 0 ${code.size} ${code.size}`}
      shapeRendering="crispEdges"
      className="size-36 rounded-lg border border-border/70 bg-white"
    >
      <path d={code.path} fill="#000" />
    </svg>
  );
}

/**
 * "Get the Rider app" (PLAN §9): the store buttons from `mobileApp.rider`, a
 * QR code per store on a desktop screen and "Open the Rider app" on a phone.
 * Nothing renders when the store has no listing to point to.
 */
export function GetRiderApp({ words, door }: { words: RiderWebWords; door: Pick<RiderDoor, "stores" | "scheme"> }) {
  const stores = [
    { key: "ios", url: door.stores.ios, label: words["getApp.appStore"] },
    { key: "android", url: door.stores.android, label: words["getApp.googlePlay"] },
  ].filter((store): store is { key: string; url: string; label: string } => Boolean(store.url));
  if (stores.length === 0) return null;

  return (
    <section className="space-y-5 rounded-2xl bg-primary/5 p-5 ring-1 ring-primary/15" aria-labelledby="get-rider-app-title">
      <div className="flex gap-4">
        <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-primary text-primary-foreground">
          <Smartphone aria-hidden="true" className="size-5" />
        </span>
        <div className="space-y-1">
          <h2 id="get-rider-app-title" className="text-lg font-semibold">
            {words["getApp.title"]}
          </h2>
          <p className="text-sm text-muted-foreground">{words["getApp.body"]}</p>
        </div>
      </div>
      <div className="flex flex-wrap gap-4">
        {stores.map((store) => (
          <div key={store.key} className="flex flex-col items-start gap-3">
            <Button asChild variant="outline" className="h-10 bg-card">
              <a href={store.url} target="_blank" rel="noopener noreferrer">
                {store.label}
                <ExternalLink aria-hidden="true" />
              </a>
            </Button>
            <div className="hidden md:block">
              <StoreQr url={store.url} label={`${words["getApp.qrLabel"]}: ${store.label}`} />
            </div>
          </div>
        ))}
      </div>
      {door.scheme ? (
        <Button asChild size="lg" className="h-11 w-full md:hidden">
          <a href={`${door.scheme}://`}>{words["getApp.open"]}</a>
        </Button>
      ) : null}
    </section>
  );
}
