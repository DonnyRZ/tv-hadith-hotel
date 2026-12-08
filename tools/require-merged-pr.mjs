/* global AbortSignal, fetch, process */

const repository = process.env.GITHUB_REPOSITORY;
const commit = process.env.GITHUB_SHA;
const token = process.env.GITHUB_TOKEN;
const apiBase = process.env.GITHUB_API_URL ?? 'https://api.github.com';

if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/u.test(repository ?? '')) {
  throw new Error('GITHUB_REPOSITORY is invalid.');
}
if (!/^[a-f0-9]{40}$/u.test(commit ?? '')) {
  throw new Error('GITHUB_SHA must be a full commit SHA.');
}
if (!token) throw new Error('GITHUB_TOKEN is required to verify the merged PR.');

const response = await fetch(
  `${apiBase}/repos/${repository}/commits/${commit}/pulls?per_page=100`,
  {
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'X-GitHub-Api-Version': '2022-11-28',
    },
    signal: AbortSignal.timeout(10_000),
  },
);
if (!response.ok) throw new Error(`GitHub PR lookup returned HTTP ${response.status}.`);

const pullRequests = await response.json();
const mergedMainPrs = pullRequests.filter(
  (pullRequest) =>
    pullRequest.base?.ref === 'main' &&
    pullRequest.base?.repo?.full_name?.toLowerCase() === repository.toLowerCase() &&
    Boolean(pullRequest.merged_at) &&
    pullRequest.state === 'closed',
);
mergedMainPrs.sort((left, right) => Date.parse(right.merged_at) - Date.parse(left.merged_at));
const pullRequest = mergedMainPrs[0];

if (!pullRequest || Number.isNaN(Date.parse(pullRequest.created_at))) {
  throw new Error('Production deploy requires a commit merged through a PR targeting main.');
}
if (!/^[a-f0-9]{40}$/u.test(pullRequest.head?.sha ?? '')) {
  throw new Error('The merged PR head commit is unavailable.');
}

const checksResponse = await fetch(
  `${apiBase}/repos/${repository}/commits/${pullRequest.head.sha}/check-runs?per_page=100`,
  {
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'X-GitHub-Api-Version': '2022-11-28',
    },
    signal: AbortSignal.timeout(10_000),
  },
);
if (!checksResponse.ok) {
  throw new Error(`GitHub mandatory-check lookup returned HTTP ${checksResponse.status}.`);
}
const checkRuns = await checksResponse.json();
const mandatoryChecks = checkRuns.check_runs.filter((check) => check.name === 'PR checks');
mandatoryChecks.sort(
  (left, right) => Date.parse(right.completed_at) - Date.parse(left.completed_at),
);
if (mandatoryChecks[0]?.status !== 'completed' || mandatoryChecks[0]?.conclusion !== 'success') {
  throw new Error('Production deploy requires the PR checks job to have succeeded.');
}

const output = process.env.GITHUB_OUTPUT;
if (!output) throw new Error('GITHUB_OUTPUT is unavailable.');
const fs = await import('node:fs/promises');
await fs.appendFile(
  output,
  `pr_number=${pullRequest.number}\npr_url=${pullRequest.html_url}\npr_created_at=${pullRequest.created_at}\n`,
  'utf8',
);

const summary = process.env.GITHUB_STEP_SUMMARY;
if (summary) {
  await fs.appendFile(
    summary,
    `## Production source verified\n\n- PR: [#${pullRequest.number}](${pullRequest.html_url})\n- Target: \`main\`\n- Commit: \`${commit}\`\n`,
    'utf8',
  );
}
