// Where this copy of the app runs. The public app (cloud/app) has no shop computer behind it: no accounts, no passwords, no /api.
export const PHONE_ONLY = process.env.NEXT_PUBLIC_TARAZU_HOST === "phone";
