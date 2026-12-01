'use strict';

/**
 * Static Web Apps puts the signed-in user into the `x-ms-client-principal` header
 * (base64 JSON) for managed functions. The header is set by the platform, the browser
 * cannot forge it.
 *
 * A user is an admin when
 *   - they have the "admin" role (assigned with an invitation in the Azure portal), or
 *   - their user name / e-mail address is listed in the ADMIN_USERS app setting
 *     (comma separated, case insensitive).
 */

function getPrincipal(request) {
  const header = request.headers.get('x-ms-client-principal');
  if (!header) return null;
  try {
    const principal = JSON.parse(Buffer.from(header, 'base64').toString('utf8'));
    if (!principal || typeof principal !== 'object' || !principal.userId) return null;
    return principal;
  } catch {
    return null;
  }
}

function adminList() {
  return String(process.env.ADMIN_USERS || '')
    .split(/[,;\s]+/)
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

function isAdmin(principal) {
  if (!principal) return false;
  const roles = Array.isArray(principal.userRoles) ? principal.userRoles : [];
  if (roles.includes('admin')) return true;
  const user = String(principal.userDetails || '').trim().toLowerCase();
  return user !== '' && adminList().includes(user);
}

module.exports = { getPrincipal, isAdmin, adminList };
