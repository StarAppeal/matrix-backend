import bcrypt from "bcryptjs";

export type PasswordErrorCode =
    | "PASSWORD_TOO_SHORT"
    | "PASSWORD_TOO_LONG"
    | "PASSWORD_NO_UPPERCASE"
    | "PASSWORD_NO_LOWERCASE"
    | "PASSWORD_NO_NUMBER"
    | "PASSWORD_NO_SPECIAL_CHAR";

export type ValidationResult = {
    valid: boolean;
    message?: string;
    code?: PasswordErrorCode;
};

// bcrypt silently ignores everything after 72 bytes.
const MAX_PASSWORD_BYTES = 72;

export class PasswordUtils {
    private constructor() {}

    public static async hashPassword(password: string): Promise<string> {
        return bcrypt.hash(password, 10);
    }

    public static async comparePassword(password: string, hashedPassword: string): Promise<boolean> {
        return bcrypt.compare(password, hashedPassword);
    }

    public static validatePassword(password: string): ValidationResult {
        const minLength = 8;
        const hasUpperCase = /[A-Z]/.test(password);
        const hasLowerCase = /[a-z]/.test(password);
        const hasNumber = /[0-9]/.test(password);
        const hasSpecialChar = /[!@#$%^&*(),.?":{}|<>]/.test(password);

        if (password.length < minLength) {
            return {
                valid: false,
                message: `Passwort muss mindestens ${minLength} Zeichen lang sein.`,
                code: "PASSWORD_TOO_SHORT",
            };
        }

        if (Buffer.byteLength(password, "utf8") > MAX_PASSWORD_BYTES) {
            return {
                valid: false,
                message: `Passwort darf höchstens ${MAX_PASSWORD_BYTES} Bytes lang sein.`,
                code: "PASSWORD_TOO_LONG",
            };
        }

        if (!hasUpperCase) {
            return {
                valid: false,
                message: "Passwort muss mindestens einen Großbuchstaben enthalten.",
                code: "PASSWORD_NO_UPPERCASE",
            };
        }

        if (!hasLowerCase) {
            return {
                valid: false,
                message: "Passwort muss mindestens einen Kleinbuchstaben enthalten.",
                code: "PASSWORD_NO_LOWERCASE",
            };
        }

        if (!hasNumber) {
            return {
                valid: false,
                message: "Passwort muss mindestens eine Zahl enthalten.",
                code: "PASSWORD_NO_NUMBER",
            };
        }

        if (!hasSpecialChar) {
            return {
                valid: false,
                message: "Passwort muss mindestens ein Sonderzeichen enthalten.",
                code: "PASSWORD_NO_SPECIAL_CHAR",
            };
        }

        return { valid: true, message: "Passwort ist gültig." };
    }
}
