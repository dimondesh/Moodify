export const ACCOUNT_BLOCKED = {
  code: "ACCOUNT_BLOCKED",
  error: "This account is blocked",
};

export function isAdminUser(userDoc) {
  return userDoc?.role === "admin";
}

export function buildReqUser(userDoc) {
  return {
    id: userDoc._id,
    email: userDoc.email,
    isAdmin: isAdminUser(userDoc),
  };
}
