/** Source dialogs and upload batches retain their original ranges through later edits. */
interface SourceSelection {
  start: number;
  end: number;
}

interface SourceRequest extends SourceSelection {
  invalid: boolean;
}

export class SourceRequests {
  private pending = new Set<SourceRequest>();

  capture(selection: SourceSelection): SourceRequest {
    const request = { ...selection, invalid: false };
    this.pending.add(request);
    return request;
  }

  release(request: SourceRequest) {
    this.pending.delete(request);
  }

  retain(request: SourceRequest) {
    this.pending.add(request);
  }

  cancel() {
    for (const request of this.pending) request.invalid = true;
    this.pending.clear();
  }

  map(old: string, next: string) {
    let prefix = 0;
    while (prefix < old.length && prefix < next.length && old[prefix] === next[prefix]) prefix++;
    let suffix = 0;
    while (
      suffix < old.length - prefix &&
      suffix < next.length - prefix &&
      old[old.length - 1 - suffix] === next[next.length - 1 - suffix]
    )
      suffix++;
    const oldEnd = old.length - suffix;
    const delta = next.length - old.length;
    for (const request of this.pending) {
      const collapsed = request.start === request.end;
      if (
        (request.end > prefix && request.start < oldEnd) ||
        (oldEnd === prefix && prefix > request.start && prefix < request.end)
      )
        request.invalid = true;
      if (request.start >= oldEnd) request.start += delta;
      if (request.end > oldEnd || (request.end === oldEnd && (collapsed || oldEnd > prefix))) request.end += delta;
    }
  }
}
