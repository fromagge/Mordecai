import type { Me, Project, Workstream } from "@/types";
import { displayName } from "@/lib/me";
import { cn } from "@/lib/util";

export function UserAvatar({
  me,
  size = 24,
  className,
}: {
  me: Me | null;
  size?: number;
  className?: string;
}) {
  const name = displayName(me);
  const box = { width: `${size / 16}rem`, height: `${size / 16}rem` };
  return me?.avatar ? (
    <img
      src={`/api/images/${me.avatar}`}
      alt=""
      style={box}
      className={cn("shrink-0 rounded-full object-cover", className)}
    />
  ) : (
    <span
      style={{ ...box, fontSize: `${Math.max(9, size * 0.4) / 16}rem` }}
      className={cn(
        "flex shrink-0 items-center justify-center rounded-full bg-gradient-to-br " +
          "from-accent/80 to-info/60 font-medium text-white",
        className,
      )}
    >
      {initials(name)}
    </span>
  );
}
// Asides in parentheses ("Alex (you)") aren't part of the name.
export const initials = (name?: string) =>
  (name ?? "?")
    .replace(/\([^)]*\)/g, " ")
    .split(/[\s@._-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((text) => text[0]!.toUpperCase())
    .join("") || "?";
const avatarSize = {
  xs: "h-4 w-4 text-3xs rounded",
  sm: "h-5 w-5 text-2xs rounded-md",
  md: "h-6 w-6 text-xs rounded-md",
  lg: "h-9 w-9 text-base rounded-lg",
  xl: "h-12 w-12 text-xl rounded-xl",
} as const;
export type AvatarSize = keyof typeof avatarSize;
export function Avatar({
  name,
  color,
  logo,
  size = "sm",
  className,
  title,
}: {
  name: string;
  color?: string;
  logo?: string;
  size?: AvatarSize;
  className?: string;
  title?: string;
}) {
  if (logo)
    return (
      <img
        src={`/api/images/${logo}`}
        alt=""
        title={title}
        className={cn("shrink-0 bg-white/5 object-cover", avatarSize[size], className)}
      />
    );
  return (
    <span
      title={title}
      aria-hidden="true"
      className={cn(
        "inline-flex shrink-0 select-none items-center justify-center font-semibold " +
          "leading-none text-canvas",
        avatarSize[size],
        className,
      )}
      style={{ backgroundColor: color || "#a277ff" }}
    >
      {(name.trim().charAt(0) || "?").toUpperCase()}
    </span>
  );
}
export const ProjectAvatar = ({
  pick: pick,
  size,
  className,
}: {
  pick?: Pick<Project, "name" | "color" | "logo">;
  size?: AvatarSize;
  className?: string;
}) =>
  pick ? (
    <Avatar
      name={pick.name}
      color={pick.color}
      logo={pick.logo}
      size={size}
      className={className}
    />
  ) : null;
export const WorkstreamAvatar = ({
  pick: pick,
  size = "xs",
  className,
}: {
  pick?: Pick<Workstream, "name" | "color">;
  size?: AvatarSize;
  className?: string;
}) =>
  pick ? <Avatar name={pick.name} color={pick.color} size={size} className={className} /> : null;
