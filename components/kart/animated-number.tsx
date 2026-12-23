"use client";

import { useEffect } from "react";
import { motion, useReducedMotion, useSpring, useTransform } from "motion/react";
import { rupees } from "@/components/kart/format";
import { cn } from "@/lib/utils";

/** A number that counts to its new value instead of jumping; money by default. */
export function AnimatedNumber({
  value,
  format = rupees,
  className,
}: {
  value: number;
  format?: (value: number) => string;
  className?: string;
}) {
  const reduced = useReducedMotion();
  const spring = useSpring(value, { stiffness: 140, damping: 22, mass: 0.6 });
  const text = useTransform(spring, (v) => format(Math.round(v)));

  useEffect(() => {
    spring.set(value);
  }, [spring, value]);

  if (reduced) return <span className={cn("tabular-nums", className)}>{format(value)}</span>;
  return <motion.span className={cn("tabular-nums", className)}>{text}</motion.span>;
}
