/** Performance validation and token refusals refer to the same environment. */
export function environmentWords(message: string) {
  return message
    .replaceAll('the Targets list', 'Performance')
    .replace(/\ba target\b/g, 'an environment')
    .replace(/\btarget(s?)\b/g, 'environment$1')
    .replace(/\bTarget(s?)\b/g, 'Environment$1');
}
