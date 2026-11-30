import type { RequestHandler } from "express";

/** Minimal Prometheus-format metrics without an extra dependency:
 *  request counts by method/route/status and a latency histogram. */
export class Metrics {
  private counts = new Map<string, number>();
  private readonly buckets = [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5];
  private bucketCounts = new Array<number>(this.buckets.length + 1).fill(0);
  private durationSum = 0;
  private durationCount = 0;

  middleware(): RequestHandler {
    return (req, res, next) => {
      const start = process.hrtime.bigint();
      res.on("finish", () => {
        const seconds = Number(process.hrtime.bigint() - start) / 1e9;
        // Use the matched route pattern (/leads/:id), not the raw URL, to keep label cardinality low.
        const route = req.route?.path ? `${req.baseUrl}${String(req.route.path)}` : "unmatched";
        const key = `method="${req.method}",route="${route}",status="${res.statusCode}"`;
        this.counts.set(key, (this.counts.get(key) ?? 0) + 1);
        const idx = this.buckets.findIndex((b) => seconds <= b);
        this.bucketCounts[idx === -1 ? this.buckets.length : idx]! += 1;
        this.durationSum += seconds;
        this.durationCount += 1;
      });
      next();
    };
  }

  render(): string {
    const lines = ["# TYPE api_http_requests_total counter"];
    for (const [labels, n] of this.counts) lines.push(`api_http_requests_total{${labels}} ${n}`);
    lines.push("# TYPE api_http_request_duration_seconds histogram");
    let cumulative = 0;
    this.buckets.forEach((b, i) => {
      cumulative += this.bucketCounts[i]!;
      lines.push(`api_http_request_duration_seconds_bucket{le="${b}"} ${cumulative}`);
    });
    lines.push(`api_http_request_duration_seconds_bucket{le="+Inf"} ${this.durationCount}`);
    lines.push(`api_http_request_duration_seconds_sum ${this.durationSum.toFixed(6)}`);
    lines.push(`api_http_request_duration_seconds_count ${this.durationCount}`);
    lines.push(`process_resident_memory_bytes ${process.memoryUsage().rss}`);
    return lines.join("\n") + "\n";
  }
}
