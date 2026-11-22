import { fieldClass } from "@/components/form-styles";
import { PASSWORD_MAX, PASSWORD_MIN } from "@/lib/password-rules";

export function PasswordField({ name, label, isNew = true }: { name: string; label: string; isNew?: boolean }) {
  return (
    <label className="flex flex-col gap-1.5 text-sm">
      {label}
      <input
        name={name}
        type="password"
        required
        minLength={isNew ? PASSWORD_MIN : undefined}
        maxLength={PASSWORD_MAX}
        autoComplete={isNew ? "new-password" : "current-password"}
        className={`w-full ${fieldClass}`}
      />
    </label>
  );
}
