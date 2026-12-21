// Adapted from the shadcn/ui Button (MIT).
import type { ComponentProps } from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { twMerge } from "tailwind-merge";

const variants = cva(
  "inline-flex cursor-pointer items-center justify-center gap-2 rounded-full text-sm font-bold transition-colors focus-visible:outline-2 focus-visible:outline-offset-4 [&_svg]:size-4",
  {
    variants: {
      variant: {
        primary:
          "bg-[var(--accent)] text-[var(--surface)] px-5 py-3 hover:opacity-85",
        ghost: "hover:bg-black/5 p-3",
      },
    },
    defaultVariants: { variant: "primary" },
  },
);
export function Button({
  asChild,
  variant,
  className,
  ...props
}: ComponentProps<"button"> &
  VariantProps<typeof variants> & { asChild?: boolean }) {
  const Tag = asChild ? Slot : "button";
  return (
    <Tag className={twMerge(variants({ variant }), className)} {...props} />
  );
}
