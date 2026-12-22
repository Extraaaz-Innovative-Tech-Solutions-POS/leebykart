import type { ReactNode } from "react";
import { getFormatter, getTranslations } from "next-intl/server";
import type { CountdownBlock, HomePaint } from "@/contracts/mobile/shop/v1/home";
import { cn } from "@/lib/utils";
import { AppImage } from "../app-image";
import { Button } from "../button";
import { RAIL } from "../edge-fade";
import { previewNow } from "../layout";
import { ProductCard } from "../product-card";
import { AppText } from "../text";

type TimeLeft = { days: number; hours: number; minutes: number; seconds: number };

/**
 * What is left until `endsAt`, in whole units. Null once the time has passed,
 * and when `endsAt` is not a time at all: there is nothing to count down to.
 */
export function timeLeft(endsAt: string, now: number): TimeLeft | null {
  const end = Date.parse(endsAt);
  if (Number.isNaN(end) || end <= now) return null;

  const secondsLeft = Math.floor((end - now) / 1000);
  return {
    days: Math.floor(secondsLeft / 86_400),
    hours: Math.floor(secondsLeft / 3_600) % 24,
    minutes: Math.floor(secondsLeft / 60) % 60,
    seconds: secondsLeft % 60,
  };
}

/**
 * A surface painted as the store asks: a linear gradient, or a colour. A radial
 * gradient, which the app cannot draw, gives way to its first colour.
 */
export function PaintBox({
  paint,
  className,
  children,
}: {
  paint: HomePaint | undefined;
  className?: string;
  children: ReactNode;
}) {
  const gradient = paint?.gradient;
  const [first, second, ...rest] = gradient?.stops ?? [];
  const linear = gradient?.kind === "LINEAR" && first && second ? gradient : undefined;
  const color = paint?.color ?? first?.color;

  const stops = linear ? [first, second, ...rest] : [];

  return (
    <div
      className={cn("relative overflow-hidden", color ? null : "bg-(--ap-surface)", className)}
      style={color && !linear ? { backgroundColor: color } : undefined}
    >
      {linear ? (
        <div
          aria-hidden
          className="absolute inset-0"
          style={{
            // The store's angle is a CSS angle: 0° points up, 90° to the right.
            backgroundImage: `linear-gradient(${linear.angle}deg, ${stops
              .map((stop) => `${stop.color} ${stop.at}%`)
              .join(", ")})`,
          }}
        />
      ) : null}
      <div className="relative">{children}</div>
    </div>
  );
}

/** A deadline with what it is about, counted down as of this render. Nothing once it has passed. */
export async function Countdown({ block }: { block: CountdownBlock }) {
  const left = timeLeft(block.endsAt, previewNow());
  if (!left) return null;

  return block.layout === "DEALS" ? <Deals block={block} left={left} /> : <Strip block={block} left={left} />;
}

type PartProps = { block: CountdownBlock; left: TimeLeft };

async function Strip({ block, left }: PartProps) {
  const color = block.textColor ? { color: block.textColor } : undefined;

  return (
    <div className="relative mx-4 overflow-hidden rounded-[16px] bg-(--ap-surface)">
      {block.image ? (
        <AppImage image={block.image} size="full" className="absolute inset-0" />
      ) : null}
      <div className="relative flex flex-col items-center gap-3 px-4 py-5">
        <Words block={block} color={color} center />
        <Clock left={left} />
        {block.cta?.href ? <Button label={block.cta.label} size="sm" /> : null}
      </div>
    </div>
  );
}

async function Deals({ block, left }: PartProps) {
  const color = block.textColor ? { color: block.textColor } : undefined;

  return (
    <PaintBox paint={block.background} className="mx-4 rounded-[16px] py-5">
      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-3 px-4">
          <Words block={block} color={color} />
          <Clock left={left} />
        </div>
        {block.products.length > 0 ? (
          <div className={`${RAIL} gap-3 px-4`}>
            {block.products.map((product) => (
              <ProductCard key={product.id} product={product} className="w-40 shrink-0" />
            ))}
          </div>
        ) : null}
        {block.cta?.href ? (
          <div className="px-4">
            <Button label={block.cta.label} size="sm" />
          </div>
        ) : null}
      </div>
    </PaintBox>
  );
}

function Words({
  block,
  color,
  center = false,
}: {
  block: CountdownBlock;
  color: { color: string } | undefined;
  center?: boolean;
}) {
  const align = center ? "text-center" : undefined;

  return (
    <div className={cn("flex flex-col gap-1", center ? "items-center" : "items-start")}>
      {block.heading ? (
        <AppText variant="heading" role="heading" className={align} style={color}>
          {block.heading}
        </AppText>
      ) : null}
      {block.subheading ? (
        <AppText variant="body" className={align} style={color}>
          {block.subheading}
        </AppText>
      ) : null}
      {block.savingsLabel ? (
        <AppText variant="label" className={cn("text-(--ap-sale)", align)}>
          {block.savingsLabel}
        </AppText>
      ) : null}
    </div>
  );
}

const UNITS = ["days", "hours", "minutes", "seconds"] as const;

async function Clock({ left }: { left: TimeLeft }) {
  const t = await getTranslations("admin.appPreview.countdown");
  const format = await getFormatter();

  return (
    <div className="flex flex-row gap-2">
      {UNITS.map((unit) => (
        <div
          key={unit}
          className="flex min-w-14 flex-col items-center rounded-[14px] bg-(--ap-primary) px-2 py-1.5"
        >
          <AppText variant="price-large" className="text-(--ap-primary-foreground)">
            {format.number(left[unit], { minimumIntegerDigits: 2 })}
          </AppText>
          <AppText variant="caption" className="text-(--ap-primary-foreground)">
            {t(unit)}
          </AppText>
        </div>
      ))}
    </div>
  );
}
