import type { CandidateRole } from "../../../../src/types/ats";
import type {
  SchedulingApplication,
  SchedulingResult,
  SchedulingSnapshot,
  UnscheduledReason,
} from "../../../../src/types/interview";

const DEFAULT_MAX_STATES = 1_000;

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
type Exclusions = Map<number, ReadonlySet<number>>;

function occupy(occupancy: Occupancy, id: string, slotId: string) {
  const slots = occupancy.get(id) ?? new Set<string>();
  slots.add(slotId);
  occupancy.set(id, slots);
}

function compareIds(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

function buildGraph(snapshot: SchedulingSnapshot, now: Date) {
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
  const interviewers = [...snapshot.interviewers].sort((a, b) =>
    compareIds(a.interviewerId, b.interviewerId),
  );

  for (const { interviewerId, permittedRoles, slotIds } of interviewers) {
    const calendars = [...new Set(permittedRoles)].map((role) => {
      const calendar = roleSlots.get(role) ?? new Map<string, number[]>();
      roleSlots.set(role, calendar);
      return calendar;
    });
    for (const slotId of new Set(slotIds)) {
      if (!slotOrder.has(slotId)) continue;
      const right = options.length;
      const occupied = occupiedInterviewers.get(interviewerId)?.has(slotId);
      if (!occupied) options.push({ interviewerId, slotId });
      for (const calendar of calendars) {
        const available = calendar.get(slotId) ?? [];
        if (!occupied) available.push(right);
        calendar.set(slotId, available);
      }
    }
  }

  const personSlots = new Map<string, Map<string, number>>();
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
      if (!eligible.length || occupiedPeople.get(personId)?.has(slotId))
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
  return { graph, options, occupiedPeople };
}

function findComponents(
  graph: readonly ApplicationEdges[],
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

  function connect(seen: Map<number, number>, resource: number, index: number) {
    const previous = seen.get(resource);
    if (previous === undefined) {
      seen.set(resource, index);
      return;
    }
    let root = find(index);
    let other = find(previous);
    if (root === other) return;
    if (sizes[root] < sizes[other]) [root, other] = [other, root];
    parents[other] = root;
    sizes[root] += sizes[other];
  }

  const interviewerSlots = new Map<number, number>();
  const personSlots = new Map<number, number>();
  graph.forEach(({ edges }, index) => {
    for (const { right, personSlot } of edges) {
      connect(interviewerSlots, right, index);
      connect(personSlots, personSlot, index);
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
      const excludedSlots = exclusions.get(left);
      for (const edge of graph[left].edges) {
        if (excludedSlots?.has(edge.personSlot)) continue;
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
      const excludedSlots = exclusions.get(left);
      let descended = false;

      while (nextEdge[left] < edges.length) {
        const edge = edges[nextEdge[left]++];
        if (excludedSlots?.has(edge.personSlot)) continue;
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

function repairMatching(
  component: readonly ApplicationEdges[],
  matching: Matching,
  exclusions: Exclusions,
) {
  const usedPersonSlots = new Map<number, number>();
  const usedInterviewerSlots = new Set<number>();
  let conflict: { left: number; other: number; personSlot: number } | undefined;
  const feasible = matching.map((edge, left) => {
    if (!edge) return;
    const other = usedPersonSlots.get(edge.personSlot);
    if (other !== undefined) {
      conflict ??= { left, other, personSlot: edge.personSlot };
      return;
    }
    usedPersonSlots.set(edge.personSlot, left);
    usedInterviewerSlots.add(edge.right);
    return edge;
  });

  if (conflict) {
    // Fill gaps where both resources are free. The relaxation still bounds the
    // result, and any unresolved conflict can be handled by branching.
    feasible.forEach((match, left) => {
      if (match) return;
      const replacement = component[left].edges.find(
        ({ right, personSlot }) =>
          !usedInterviewerSlots.has(right) &&
          !usedPersonSlots.has(personSlot) &&
          !exclusions.get(left)?.has(personSlot),
      );
      if (!replacement) return;
      feasible[left] = replacement;
      usedPersonSlots.set(replacement.personSlot, left);
      usedInterviewerSlots.add(replacement.right);
    });
  }
  return { feasible, conflict, size: usedPersonSlots.size };
}

function solveComponent(
  component: readonly ApplicationEdges[],
  budget: { remaining: number },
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
    const bound = Math.min(size, upperBound);
    if (bound <= bestSize) continue;

    const {
      feasible,
      conflict,
      size: feasibleSize,
    } = repairMatching(component, matching, exclusions);
    if (feasibleSize > bestSize) {
      best = feasible;
      bestSize = feasibleSize;
    }
    if (!conflict || bound <= bestSize) continue;

    // A legal result omits at least one of these two application/slot pairs,
    // regardless of which compatible interviewer it uses for the other one.
    for (const left of [conflict.other, conflict.left]) {
      const branch = new Map(exclusions);
      branch.set(
        left,
        new Set([...(branch.get(left) ?? []), conflict.personSlot]),
      );
      pending.push({ exclusions: branch, upperBound: bound });
    }
  }

  return { best, complete: true };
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

  const { graph, options, occupiedPeople } = buildGraph(snapshot, now);
  const matchedByApplication = new Map<
    string,
    { interviewerId: string; slotId: string }
  >();
  const incomplete = new Set<string>();
  const budget = { remaining: maxStates };

  for (const component of findComponents(graph)) {
    const { best, complete } = solveComponent(component, budget);
    component.forEach(
      ({ application: { participationId, personId } }, left) => {
        if (!complete) incomplete.add(participationId);
        const edge = best[left];
        if (!edge) return;
        const assignment = options[edge.right];
        matchedByApplication.set(participationId, assignment);
        occupy(occupiedPeople, personId, assignment.slotId);
      },
    );
  }

  const assignments: SchedulingResult["assignments"] = [];
  const unscheduled: SchedulingResult["unscheduled"] = [];
  for (const {
    application: { participationId, personId },
    sharedSlots,
    edges,
    unavailableReason,
  } of graph) {
    const assignment = matchedByApplication.get(participationId);
    if (assignment) {
      assignments.push({ participationId, ...assignment });
      continue;
    }

    const personOccupied = occupiedPeople.get(personId);
    let reason = unavailableReason;
    if (!reason) {
      if (incomplete.has(participationId)) reason = "SEARCH_INCOMPLETE";
      else if (sharedSlots.every((slotId) => personOccupied?.has(slotId)))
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
