# RackFlow

RackFlow is a browser-based computational experiment for comparing finite bike-rack capacity scenarios. It compares a discrete-event Monte Carlo estimate with an independent steady-state mathematical result. All example inputs are hypothetical, not measurements of the University of Waterloo or any other campus.

## Run locally

Requires a modern browser, Python 3 (for the local static server), and Node.js (for tests). From this directory:

```sh
python3 -m http.server 8000 --bind 127.0.0.1
```

Open http://127.0.0.1:8000/ in your browser. The simulation runs locally; it needs no external services, accounts, data or assets. Stop the server with Ctrl+C. Run the engine tests separately:

```sh
node --test engine.test.mjs
```

## Model and analytic benchmark

Model a rack as an M/M/c/c loss system: `c` identical parking positions, independent Poisson arrivals at a constant rate λ per hour, and independent exponentially distributed dwell times with mean `d` hours (departure rate μ = 1/d per occupied position). A rider who arrives when every position is occupied is blocked immediately; there is no queue, retry, alternative rack, reservation or priority. The offered load is `a = λd` Erlangs, which is not utilization.

The independent Erlang-B recurrence starts at `B₀ = 1` and for `k = 1,...,c` computes `Bₖ = aBₖ₋₁/(k + aBₖ₋₁)`. This equals the steady-state probability of blocking, `P(N=c)`, under the Poisson-arrival assumption. Expected occupied positions are `a(1−B_c)`; mean utilization is that expectation divided by `c`; admitted and blocked arrivals per hour are `λ(1−B_c)` and `λB_c`. This benchmark is evaluated separately from the simulated event history. See [Columbia University queueing notes, Erlang B and C Formulas, equations (1.4), (1.7) and Problem 5](https://www.columbia.edu/~ww2040/ErlangBandCFormulas.pdf).

## Simulation and interpretation

The discrete-event model starts empty, samples interarrival and dwell times from exponential distributions, and advances between arrival/departure events rather than fixed intervals. A seeded pseudo-random stream makes an experiment reproducible; replicate streams yield estimates of stochastic variability. Discard the warm-up period from both arrival counters and time-integrated occupancy, preserving the occupied state across the measurement boundary. Measure blocked arrivals divided by all measured arrivals, and occupancy as occupied-position hours divided by measured hours. If there are no measured arrivals, the blocking fraction and interval are not estimable (represented by null); occupancy remains estimable. Replications with no measured arrivals have no blocking fraction and are excluded from replicate variability. When only one replication contains arrivals, the interval is conservatively uninformative (0–100%). Replicate means quantify variation; when displayed, an approximate interval summarizes Monte Carlo sampling error, not uncertainty about actual campus conditions. Short runs, small replicate counts, rare blocks and residual warm-up bias can limit interval accuracy; an interval need not contain the theoretical value in every experiment. Longer warm-up/measurement and more independent replicates can improve numerical estimates, but cannot correct model misspecification.

### Hypothetical baseline

| Input / result | Value |
| --- | ---: |
| Rack capacity | 12 positions |
| Arrival rate | 10 riders/hour |
| Mean dwell | 72 minutes (1.2 hours) |
| Offered load | 12 Erlangs |
| Exact blocking probability | 19.8567% |
| Exact mean occupied | 9.6172 positions |
| Exact mean utilization | 80.1433% |
| Exact admitted / blocked rate | 8.0143 / 1.9857 riders/hour |

The values were independently cross-checked with normalized truncated-Poisson weights `a^n/n!` for `n=0…c`; changing capacity or dwell changes the model’s predictions, not observed demand. Even offered load equal to capacity does not imply every rack is occupied all the time. Real campus arrivals may surge after classes, dwell may depend on time of day, and racks vary by location, availability and rider preferences. No empirical calibration, field validation, real-world prediction or policy recommendation is made.

## Proposed campus validation (not performed)

With appropriate campus permission, observe a known rack on multiple class days. Count all classifiable attempted arrivals, including riders who find every usable space occupied and leave; report ambiguous attempts separately. Record only anonymous aggregate occupancy and parking durations, with durations crossing the observation window treated as censored. Do not collect identifying information.

Predefine observation windows, performance tolerances and any illustrative blocking target before examining results. Estimate arrival rates and dwell distributions on calibration days, then freeze the model and evaluate it on separate holdout days. Report absolute errors for blocking fraction and mean occupancy, with uncertainty that accounts for clustering by observation day. Persistent disagreement, insufficient observations or failure of the arrival/dwell assumptions means the model must be revised, rejected or deemed inconclusive, not declared validated. No campus observations have been collected and no real-world capacity recommendation is made.

## Authorship and reproducibility

AI assistance was used to develop the software and draft the explanatory material. The model, assumptions, seed and analytic comparison are presented explicitly so results can be independently checked. No external assets, datasets, tracking, network-dependent services or fabricated campus observations are used.
