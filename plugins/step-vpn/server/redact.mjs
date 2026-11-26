export function redactSensitive(value) {
  return String(value ?? '')
    .replace(/\b([a-z][a-z0-9+.-]*:\/\/)([^/\s@]+)@/giu, '$1***@')
    .replace(/(authorization\s*[=:]\s*bearer\s+)([^\s,;]+)/giu, '$1***')
    .replace(/((?:password|passwd|pwd|token|secret|api[_-]?key)\s*(?:[=:]\s*|\s+))([^\s,;]+)/giu, '$1***')
    .replace(/(username\s*(?:[=:]\s*|\s+))([^\s,;]+)/giu, '$1***')
    .replace(/\b([a-z0-9._%+-]+):([^\s/@]+)@/giu, '***:***@');
}
