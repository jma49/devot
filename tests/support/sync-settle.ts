export async function settle(...devices: { sync(): Promise<unknown> }[]) {
  for (let round = 0; round < 2; round += 1) for (const d of devices) await d.sync()
}
