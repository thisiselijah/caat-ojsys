import { fieldClass } from "@/components/form-styles";
import { PASSWORD_MAX, PASSWORD_MIN } from "@/lib/password-rules";

/** `min`: of a new password, passwordMin() of whose it is. */
export function PasswordField({
  name,
  label,
  isNew = true,
  min = PASSWORD_MIN,
}: {
  name: string;
  label: string;
  isNew?: boolean;
  min?: number;
}) {
  return (
    <label className="flex flex-col gap-1.5 text-sm">
      {label}
      <input
        name={name}
        type="password"
        required
        minLength={isNew ? min : undefined}
        maxLength={PASSWORD_MAX}
        autoComplete={isNew ? "new-password" : "current-password"}
        className={`w-full ${fieldClass}`}
      />
    </label>
  );
}

/** Says beforehand what src/lib/new-password.ts refuses. */
export function PasswordHint({ min = PASSWORD_MIN }: { min?: number }) {
  return (
    <p className="text-xs text-zinc-500 dark:text-zinc-400">
      至少 {min} 個字元，不能太常見，也不能包含帳號。
    </p>
  );
}
