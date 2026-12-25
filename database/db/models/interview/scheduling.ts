import type { CandidateRole } from "../../../../src/types/ats";
import type {
  SchedulingApplication,
  SchedulingResult,
  SchedulingSnapshot,
  UnscheduledReason,
} from "../../../../src/types/interview";

const DEFAULT_MAX_STATES = 1_000;
const MAX_BALANCING_DISPLACEMENTS = 1_000;

interface MatchEdge {
  right: number;
  personSlot: number;
}

interface ApplicationEdges {
  application: SchedulingApplication;
  sharedSlots: string[];
  edges: MatchEdge[];
  unavailableReason?: UnscheduledReason;
}

type Occupancy = Map<string, Set<string>>;
type SlotOverlaps = Map<string, string[]>;
type ResourceCalendars = Map<string, Map<string, number>>;
type ResourceConflicts = Map<number, number[]>;
type MatchResource = keyof MatchEdge;
type Exclusions = Map<number, Partial<Record<MatchResource, ReadonlySet<number>>>>;

function isExcluded(edge: MatchEdge, exclusions: Exclusions, left: number) {
  const excluded = exclusions.get(left);
  return excluded?.personSlot?.has(edge.personSlot) || excluded?.right?.has(edge.right);
}

function occupy(occupancy: Occupancy, id: string, slotId: string) {
  const slots = occupancy.get(id) ?? new Set<string>();
  slots.add(slotId);
  occupancy.set(id, slots);
}

function compareIds(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

function findConflictingSlots(slots: SchedulingSnapshot["slots"], bufferMs: number): SlotOverlaps {
  const intervals = slots.map(({ id, startsAt, endsAt }) => ({
    id, start: Date.parse(startsAt), end: Date.parse(endsAt),
  })).sort((a, b) => a.start - b.start || compareIds(a.id, b.id));
  const overlapping = new Map(intervals.map(({ id }) => [id, [id]]));
  for (const [index, slot] of intervals.entries()) {
    for (let next = index + 1; next < intervals.length; next++) {
      const other = intervals[next];
      if (other.start >= slot.end + bufferMs) break;
      overlapping.get(slot.id)!.push(other.id);
      overlapping.get(other.id)!.push(slot.id);
    }
  }
  return overlapping;
}

function findResourceConflicts(calendars: ResourceCalendars, overlapping: SlotOverlaps): ResourceConflicts {
  const conflicts: ResourceConflicts = new Map();
  for (const calendar of calendars.values()) {
    for (const [slotId, resource] of calendar) {
      const neighbors = (overlapping.get(slotId) ?? []).flatMap((otherSlot) => {
        const other = calendar.get(otherSlot);
        return other === undefined ? [] : [other];
      });
      conflicts.set(resource, neighbors);
    }
  }
  return conflicts;
}

function isOccupied(occupancy: Occupancy, id: string, slotId: string, overlapping: SlotOverlaps) {
  const reserved = occupancy.get(id);
  return reserved && overlapping.get(slotId)?.some((other) => reserved.has(other));
}

function buildGraph(snapshot: SchedulingSnapshot, now: Date, bufferMs: number) {
  const overlapping = findConflictingSlots(snapshot.slots, bufferMs);
  const fixedApplications = new Set<string>();
  const occupiedPeople: Occupancy = new Map();
  const occupiedInterviewers: Occupancy = new Map();
  for (const booking of snapshot.fixedBookings) {
    fixedApplications.add(booking.participationId);
    occupy(occupiedPeople, booking.personId, booking.slotId);
    occupy(occupiedInterviewers, booking.interviewerId, booking.slotId);
  }

  const cutoff = now.getTime();
  const futureSlots = snapshot.slots
    .filter(({ startsAt }) => Date.parse(startsAt) > cutoff)
    .sort(
      (a, b) => compareIds(a.startsAt, b.startsAt) || compareIds(a.id, b.id),
    );
  const slotOrder = new Map(futureSlots.map(({ id }, index) => [id, index]));
  const roleSlots = new Map<CandidateRole, Map<string, number[]>>();
  const options: { interviewerId: string; slotId: string }[] = [];
  const interviewerSlots: ResourceCalendars = new Map();
  const interviewers = [...snapshot.interviewers].sort((a, b) =>
    compareIds(a.interviewerId, b.interviewerId),
  );

  for (const { interviewerId, permittedRoles, slotIds } of interviewers) {
    const availableSlots = new Map<string, number>();
    interviewerSlots.set(interviewerId, availableSlots);
    const calendars = [...new Set(permittedRoles)].map((role) => {
      const calendar = roleSlots.get(role) ?? new Map<string, number[]>();
      roleSlots.set(role, calendar);
      return { role, calendar };
    });
    for (const slotId of new Set(slotIds)) {
      const index = slotOrder.get(slotId);
      if (index === undefined) continue;
      const slotRole = futureSlots[index].role;
      if (slotRole && !permittedRoles.includes(slotRole)) continue;
      const right = options.length;
      const occupied = isOccupied(occupiedInterviewers, interviewerId, slotId, overlapping);
      if (!occupied) {
        options.push({ interviewerId, slotId });
        availableSlots.set(slotId, right);
      }
      for (const { role, calendar } of calendars) {
        if (slotRole && slotRole !== role) continue;
        const available = calendar.get(slotId) ?? [];
        if (!occupied) available.push(right);
        calendar.set(slotId, available);
      }
    }
  }

  const personSlots: ResourceCalendars = new Map();
  let nextPersonSlot = 0;
  const applications = snapshot.applications
    .filter(({ participationId }) => !fixedApplications.has(participationId))
    .sort((a, b) => compareIds(a.participationId, b.participationId));
  const graph = applications.map((application): ApplicationEdges => {
    const { personId, role, slotIds } = application;
    const sharedSlots: string[] = [];
    const edges: MatchEdge[] = [];
    const calendar = roleSlots.get(role);
    const personCalendar =
      personSlots.get(personId) ?? new Map<string, number>();
    personSlots.set(personId, personCalendar);
    if (!slotIds.length)
      return {
        application,
        sharedSlots,
        edges,
        unavailableReason: "MISSING_AVAILABILITY",
      };
    if (!calendar)
      return {
        application,
        sharedSlots,
        edges,
        unavailableReason: "NO_QUALIFIED_INTERVIEWER",
      };

    const selected = [...new Set(slotIds)].filter((id) => slotOrder.has(id));
    selected.sort((a, b) => slotOrder.get(a)! - slotOrder.get(b)!);
    for (const slotId of selected) {
      const eligible = calendar.get(slotId);
      if (!eligible) continue;
      sharedSlots.push(slotId);
      if (!eligible.length || isOccupied(occupiedPeople, personId, slotId, overlapping))
        continue;
      const personSlot = personCalendar.get(slotId) ?? nextPersonSlot++;
      personCalendar.set(slotId, personSlot);
      for (const right of eligible) edges.push({ right, personSlot });
    }

    return {
      application,
      sharedSlots,
      edges,
      unavailableReason: sharedSlots.length ? undefined : "NO_SHARED_TIME",
    };
  });
  return {
    graph, options, occupiedPeople, overlapping,
    conflicts: {
      right: findResourceConflicts(interviewerSlots, overlapping),
      personSlot: findResourceConflicts(personSlots, overlapping),
    },
  };
}

function findComponents(
  graph: readonly ApplicationEdges[],
  conflicts: Record<MatchResource, ResourceConflicts>,
): ApplicationEdges[][] {
  const parents = graph.map((_, index) => index);
  const sizes = graph.map(() => 1);
  function find(index: number): number {
    while (parents[index] !== index) {
      parents[index] = parents[parents[index]];
      index = parents[index];
    }
    return index;
  }

  function connect(index: number, previous: number) {
    let root = find(index);
    let other = find(previous);
    if (root === other) return;
    if (sizes[root] < sizes[other]) [root, other] = [other, root];
    parents[other] = root;
    sizes[root] += sizes[other];
  }

  const interviewerSlots = new Map<number, number>();
  const personSlots = new Map<number, number>();
  function connectResource(seen: Map<number, number>, conflicts: number[], resource: number, index: number) {
    if (seen.get(resource) === index) return;
    for (const other of conflicts) {
      const previous = seen.get(other);
      if (previous !== undefined) connect(index, previous);
    }
    seen.set(resource, index);
  }
  graph.forEach(({ edges }, index) => {
    for (const { right, personSlot } of edges) {
      connectResource(interviewerSlots, conflicts.right.get(right)!, right, index);
      connectResource(personSlots, conflicts.personSlot.get(personSlot)!, personSlot, index);
    }
  });

  const components = new Map<number, ApplicationEdges[]>();
  graph.forEach((row, index) => {
    if (!row.edges.length) return;
    const root = find(index);
    const component = components.get(root) ?? [];
    component.push(row);
    components.set(root, component);
  });
  return [...components.values()];
}

type Matching = (MatchEdge | undefined)[];

// Hopcroft–Karp finds every shortest augmenting path before building new layers.
function maximumMatching(
  graph: readonly ApplicationEdges[],
  exclusions: Exclusions,
) {
  const leftMatch: Matching = Array.from({ length: graph.length });
  const rightMatch = new Map<number, number>();
  const distances = new Int32Array(graph.length);
  const nextEdge = new Uint32Array(graph.length);
  let size = 0;

  function layer(): number {
    distances.fill(-1);
    const queue: number[] = [];
    leftMatch.forEach((edge, left) => {
      if (edge) return;
      distances[left] = 0;
      queue.push(left);
    });
    let shortest = Infinity;
    for (let head = 0; head < queue.length; head++) {
      const left = queue[head];
      const depth = distances[left] + 1;
      if (depth > shortest) break;
      for (const edge of graph[left].edges) {
        if (isExcluded(edge, exclusions, left)) continue;
        const nextLeft = rightMatch.get(edge.right);
        if (nextLeft === undefined) shortest = depth;
        else if (depth < shortest && distances[nextLeft] === -1) {
          distances[nextLeft] = depth;
          queue.push(nextLeft);
        }
      }
    }
    return shortest;
  }

  function augment(root: number, shortest: number): boolean {
    const leftPath = [root];
    const edgePath: MatchEdge[] = [];
    while (leftPath.length) {
      const left = leftPath[leftPath.length - 1];
      const depth = distances[left] + 1;
      const { edges } = graph[left];
      let descended = false;

      while (nextEdge[left] < edges.length) {
        const edge = edges[nextEdge[left]++];
        if (isExcluded(edge, exclusions, left)) continue;
        const nextLeft = rightMatch.get(edge.right);
        if (nextLeft === undefined && depth === shortest) {
          edgePath.push(edge);
          leftPath.forEach((left, index) => {
            const match = edgePath[index];
            leftMatch[left] = match;
            rightMatch.set(match.right, left);
          });
          return true;
        }
        if (
          nextLeft !== undefined &&
          depth < shortest &&
          distances[nextLeft] === depth
        ) {
          leftPath.push(nextLeft);
          edgePath.push(edge);
          descended = true;
          break;
        }
      }

      if (descended) continue;
      distances[left] = -1;
      leftPath.pop();
      edgePath.pop();
    }
    return false;
  }

  for (let shortest = layer(); shortest < Infinity; shortest = layer()) {
    nextEdge.fill(0);
    leftMatch.forEach((edge, left) => {
      if (!edge && distances[left] === 0 && augment(left, shortest)) size++;
    });
  }
  return { matching: leftMatch, size };
}

function getPersonBound(component: readonly ApplicationEdges[]): number {
  const capacity = new Map<
    string,
    { applications: number; slots: Set<number> }
  >();
  for (const {
    application: { personId },
    edges,
  } of component) {
    const person = capacity.get(personId) ?? {
      applications: 0,
      slots: new Set<number>(),
    };
    person.applications++;
    for (const { personSlot } of edges) person.slots.add(personSlot);
    capacity.set(personId, person);
  }

  let total = 0;
  for (const { applications, slots } of capacity.values()) {
    total += Math.min(applications, slots.size);
  }
  return total;
}

function bookingCalendar(conflicts: Record<MatchResource, ResourceConflicts>) {
  const occupied = { personSlot: new Map<number, number>(), right: new Map<number, number>() };
  const resources = ["personSlot", "right"] as const;

  function findConflict(edge: MatchEdge) {
    for (const resource of resources) {
      for (const neighbor of conflicts[resource].get(edge[resource])!) {
        const other = occupied[resource].get(neighbor);
        if (other !== undefined) return { other, resource };
      }
    }
  }

  function reserve(edge: MatchEdge, left: number) {
    for (const resource of resources) occupied[resource].set(edge[resource], left);
  }

  function release(edge: MatchEdge) {
    for (const resource of resources) occupied[resource].delete(edge[resource]);
  }

  return { findConflict, reserve, release, size: () => occupied.right.size };
}

function repairMatching(
  component: readonly ApplicationEdges[],
  matching: Matching,
  exclusions: Exclusions,
  conflicts: Record<MatchResource, ResourceConflicts>,
) {
  const calendar = bookingCalendar(conflicts);
  let conflict: { left: number; other: number; resource: MatchResource } | undefined;
  const feasible = matching.map((edge, left) => {
    if (!edge) return;
    const collision = calendar.findConflict(edge);
    if (collision) {
      conflict ??= { left, ...collision };
      return;
    }
    calendar.reserve(edge, left);
    return edge;
  });

  if (conflict) {
    // Fill gaps where both resources are free. The relaxation still bounds the
    // result, and any unresolved conflict can be handled by branching.
    feasible.forEach((match, left) => {
      if (match) return;
      const replacement = component[left].edges.find(
        (edge) => !isExcluded(edge, exclusions, left) && !calendar.findConflict(edge),
      );
      if (!replacement) return;
      feasible[left] = replacement;
      calendar.reserve(replacement, left);
    });
  }
  return { feasible, conflict, size: calendar.size() };
}

type BookingWindow = { interviewerId: string; start: number; end: number };

function packByFinishTime(
  component: readonly ApplicationEdges[],
  conflicts: Record<MatchResource, ResourceConflicts>,
  windows: BookingWindow[],
) {
  const applicationsByWindow = new Map<number, { edge: MatchEdge; left: number }[]>();
  const shortestDurations = component.map(({ edges }, left) => {
    let shortest = Infinity;
    for (const edge of edges) {
      const { start, end } = windows[edge.right];
      shortest = Math.min(shortest, end - start);
      const entries = applicationsByWindow.get(edge.right) ?? [];
      entries.push({ edge, left });
      applicationsByWindow.set(edge.right, entries);
    }
    return shortest;
  });
  const windowIds = [...applicationsByWindow.keys()];

  // Each interviewer can use at most the union of their available intervals.
  const coveredThrough = new Map<string, number>();
  let staffTime = 0;
  windowIds.sort((a, b) => windows[a].start - windows[b].start);
  for (const id of windowIds) {
    const { interviewerId, start, end } = windows[id];
    const previousEnd = coveredThrough.get(interviewerId) ?? start;
    staffTime += Math.max(0, end - Math.max(start, previousEnd));
    coveredThrough.set(interviewerId, Math.max(previousEnd, end));
  }
  let upperBound = 0;
  for (const duration of shortestDurations.sort((a, b) => a - b)) {
    if (duration > staffTime) break;
    staffTime -= duration;
    upperBound++;
  }

  const calendar = bookingCalendar(conflicts);
  const matching: Matching = Array.from({ length: component.length });
  const earliestFinish = new Map<string, number>();
  let windowCapacity = 0;
  // Earlier finishes leave more of the day available for later interviews.
  windowIds.sort((a, b) => windows[a].end - windows[b].end || compareIds(windows[a].interviewerId, windows[b].interviewerId));
  for (const id of windowIds) {
    // Ignoring candidate availability, earliest-finish packing bounds each interviewer's capacity.
    const { interviewerId, start, end } = windows[id];
    if (start >= (earliestFinish.get(interviewerId) ?? -Infinity)) {
      earliestFinish.set(interviewerId, end);
      windowCapacity++;
    }
    const choice = applicationsByWindow.get(id)!.find(({ edge, left }) => !matching[left] && !calendar.findConflict(edge));
    if (!choice) continue;
    matching[choice.left] = choice.edge;
    calendar.reserve(choice.edge, choice.left);
  }
  return { matching, size: calendar.size(), upperBound: Math.min(upperBound, windowCapacity) };
}

function solveComponent(
  component: readonly ApplicationEdges[],
  budget: { remaining: number },
  conflicts: Record<MatchResource, ResourceConflicts>,
  windows: BookingWindow[],
) {
  const personBound = getPersonBound(component);
  const pending: { exclusions: Exclusions; upperBound: number }[] = [
    { exclusions: new Map(), upperBound: personBound },
  ];
  let best: Matching = [];
  let bestSize = 0;

  while (pending.length) {
    const { exclusions, upperBound } = pending.pop()!;
    if (upperBound <= bestSize) continue;
    if (budget.remaining === 0) return { best, complete: false };
    budget.remaining--;

    const { matching, size } = maximumMatching(component, exclusions);
    let bound = Math.min(size, upperBound);
    if (bound <= bestSize) continue;

    const {
      feasible,
      conflict,
      size: feasibleSize,
    } = repairMatching(component, matching, exclusions, conflicts);
    if (feasibleSize > bestSize) {
      best = feasible;
      bestSize = feasibleSize;
    }
    if (!conflict || bound <= bestSize) continue;

    if (!exclusions.size && component.some(({ edges }) =>
      edges.some(({ right }) => conflicts.right.get(right)!.length > 1),
    )) {
      const packed = packByFinishTime(component, conflicts, windows);
      if (packed.size > bestSize) {
        best = packed.matching;
        bestSize = packed.size;
      }
      bound = Math.min(bound, packed.upperBound);
      if (bound <= bestSize) continue;
    }

    // A legal result omits at least one conflicting choice. When the conflict
    // belongs to the person, changing just the interviewer cannot resolve it.
    const { resource } = conflict;
    for (const left of [conflict.other, conflict.left]) {
      const branch = new Map(exclusions);
      const excluded = exclusions.get(left);
      branch.set(left, {
        ...excluded,
        [resource]: new Set([...(excluded?.[resource] ?? []), matching[left]![resource]]),
      });
      pending.push({ exclusions: branch, upperBound: bound });
    }
  }

  return { best, complete: true };
}

function balanceInterviewerWorkload(
  graph: readonly ApplicationEdges[],
  matching: Map<string, MatchEdge>,
  windows: readonly BookingWindow[],
  conflicts: Record<MatchResource, ResourceConflicts>,
  fixedBookings: SchedulingSnapshot["fixedBookings"],
) {
  const bookings = graph.flatMap(({ application: { participationId }, edges }) => {
    const match = matching.get(participationId);
    return match ? [{ participationId, edges, match }] : [];
  });
  const calendar = bookingCalendar(conflicts);
  const interviewers = new Set(windows.map(({ interviewerId }) => interviewerId));
  const workloads = new Map<string, number>();
  const interviewerOf = (edge: MatchEdge) => windows[edge.right].interviewerId;
  const workload = (interviewer: string) => workloads.get(interviewer) ?? 0;
  for (const { interviewerId } of fixedBookings) {
    workloads.set(interviewerId, workload(interviewerId) + 1);
  }
  bookings.forEach(({ match }, index) => {
    calendar.reserve(match, index);
    const interviewer = interviewerOf(match);
    workloads.set(interviewer, workload(interviewer) + 1);
  });

  let displacementsRemaining = MAX_BALANCING_DISPLACEMENTS;

  // The caller releases the booking before a transfer and restores it on failure.
  // The source loses one booking and the final recipient gains one. Any
  // intervening interviewer keeps their count by exchanging two bookings.
  function transfer(
    index: number,
    recipientLimit: number,
    visited: Set<string>,
    allowDisplacement: boolean,
  ): string | undefined {
    const booking = bookings[index];

    let next: MatchEdge | undefined;
    let lowestWorkload = recipientLimit;
    for (const edge of booking.edges) {
      const interviewer = interviewerOf(edge);
      const load = workload(interviewer);
      if (
        load >= lowestWorkload ||
        visited.has(interviewer) ||
        calendar.findConflict(edge)
      ) continue;
      next = edge;
      lowestWorkload = load;
    }
    if (next) {
      booking.match = next;
      calendar.reserve(next, index);
      return interviewerOf(next);
    }

    if (allowDisplacement) {
      for (const edge of booking.edges) {
        if (displacementsRemaining === 0) break;
        const interviewer = interviewerOf(edge);
        if (visited.has(interviewer)) continue;
        const collision = calendar.findConflict(edge);
        if (collision?.resource === "personSlot") continue;
        const candidates = collision ? [collision.other] : bookings.keys();
        for (const other of candidates) {
          const displaced = bookings[other].match;
          if (interviewerOf(displaced) !== interviewer) continue;
          if (displacementsRemaining === 0) break;
          displacementsRemaining--;
          calendar.release(displaced);
          if (calendar.findConflict(edge)) {
            calendar.reserve(displaced, other);
            continue;
          }

          // Hold the new slot while relocating the displaced booking.
          calendar.reserve(edge, index);
          visited.add(interviewer);
          const recipient = transfer(other, recipientLimit, visited, true);
          visited.delete(interviewer);
          if (recipient !== undefined) {
            booking.match = edge;
            return recipient;
          }
          calendar.release(edge);
          calendar.reserve(displaced, other);
        }
      }
    }
  }

  function improve(allowDisplacement: boolean) {
    let improved = false;
    const minimum = Math.min(...Array.from(interviewers, workload));
    bookings.forEach(({ match }, index) => {
      const source = interviewerOf(match);
      const load = workload(source);
      if (load - minimum < 2) return;
      calendar.release(match);
      const recipient = transfer(
        index,
        load - 1,
        new Set([source]),
        allowDisplacement,
      );
      if (recipient === undefined) {
        calendar.reserve(match, index);
        return;
      }
      workloads.set(source, load - 1);
      workloads.set(recipient, workload(recipient) + 1);
      improved = true;
    });
    return improved;
  }

  // A transfer runs only when it reduces the sum of squared booking counts.
  while (improve(false) || (displacementsRemaining > 0 && improve(true))) {
    // Start with direct moves again after every successful round.
  }

  for (const { participationId, match } of bookings) matching.set(participationId, match);
}

export function scheduleInterviews(
  snapshot: SchedulingSnapshot,
  { now, maxStates = DEFAULT_MAX_STATES }: { now: Date; maxStates?: number },
): SchedulingResult {
  if (!Number.isFinite(now.getTime()))
    throw new RangeError("Scheduling requires a valid current time");
  if (!Number.isSafeInteger(maxStates) || maxStates < 0) {
    throw new RangeError(
      "Scheduling state budget must be a nonnegative integer",
    );
  }

  const bufferMs = (snapshot.bufferTimeMinutes ?? 0) * 60_000;
  const { graph, options, occupiedPeople, overlapping, conflicts } = buildGraph(snapshot, now, bufferMs);
  // Reserve the break as part of each interval when computing packing bounds.
  const bySlot = new Map(snapshot.slots.map(({ id, startsAt, endsAt }) => [
    id, { start: Date.parse(startsAt), end: Date.parse(endsAt) + bufferMs },
  ]));
  const windows = options.map(({ slotId, interviewerId }) => ({ ...bySlot.get(slotId)!, interviewerId }));
  const matchedByApplication = new Map<string, MatchEdge>();
  const incomplete = new Set<string>();
  const budget = { remaining: maxStates };

  for (const component of findComponents(graph, conflicts)) {
    const { best, complete } = solveComponent(component, budget, conflicts, windows);
    component.forEach(
      ({ application: { participationId } }, left) => {
        if (!complete) incomplete.add(participationId);
        const edge = best[left];
        if (edge) matchedByApplication.set(participationId, edge);
      },
    );
  }

  balanceInterviewerWorkload(
    graph,
    matchedByApplication,
    windows,
    conflicts,
    snapshot.fixedBookings,
  );

  const assignments: SchedulingResult["assignments"] = [];
  for (const { application: { participationId, personId } } of graph) {
    const edge = matchedByApplication.get(participationId);
    if (!edge) continue;
    const assignment = options[edge.right];
    assignments.push({ participationId, ...assignment });
    occupy(occupiedPeople, personId, assignment.slotId);
  }
  const unscheduled: SchedulingResult["unscheduled"] = [];
  for (const {
    application: { participationId, personId },
    sharedSlots,
    edges,
    unavailableReason,
  } of graph) {
    if (matchedByApplication.has(participationId)) continue;

    let reason = unavailableReason;
    if (!reason) {
      if (incomplete.has(participationId)) reason = "SEARCH_INCOMPLETE";
      else if (sharedSlots.every((slotId) => isOccupied(occupiedPeople, personId, slotId, overlapping)))
        reason = "PERSON_CONFLICT";
      else reason = edges.length ? "COMPETITION" : "OCCUPIED_SLOTS";
    }
    unscheduled.push({ participationId, reason });
  }
  return {
    complete: !incomplete.size,
    assignments,
    unscheduled,
    scheduledCount: assignments.length,
    unscheduledCount: unscheduled.length,
  };
}
