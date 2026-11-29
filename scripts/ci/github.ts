// GitHub REST calls from workflow scripts, with the job's token (GH_TOKEN or GITHUB_TOKEN).

/** `path` under this repository (`GITHUB_REPOSITORY`). */
export const repoPath = (path: string) => `/repos/${process.env['GITHUB_REPOSITORY'] ?? ''}${path}`

export function githubFetch(path: string, init: RequestInit = {}): Promise<Response> {
  return fetch(`https://api.github.com${path}`, {
    ...init,
    headers: {
      accept: 'application/vnd.github+json',
      authorization: `Bearer ${process.env['GH_TOKEN'] ?? process.env['GITHUB_TOKEN'] ?? ''}`,
      'x-github-api-version': '2022-11-28',
      ...(init.body ? { 'content-type': 'application/json' } : {}),
    },
  })
}

/** The answer's JSON, or undefined for an empty one; a failed status throws `<code> status=<n> path=<path>`. */
export async function github<T>(path: string, code: string, init?: RequestInit): Promise<T> {
  const response = await githubFetch(path, init)
  if (!response.ok) throw new Error(`${code} status=${response.status} path=${path}`)
  const text = await response.text()
  return (text ? JSON.parse(text) : undefined) as T
}

/** Every job of a workflow run in this repository, page by page. */
export async function runJobs<Job>(run: number, code: string): Promise<Job[]> {
  const jobs: Job[] = []
  for (let page = 1; ; page++) {
    const batch = await github<{ jobs: Job[] }>(
      repoPath(`/actions/runs/${run}/jobs?per_page=100&page=${page}`),
      code,
    )
    jobs.push(...batch.jobs)
    if (batch.jobs.length < 100) return jobs
  }
}
