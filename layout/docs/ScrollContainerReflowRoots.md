# Independent scroll-container reflow roots

An eligible `ScrollContainerFrame` can become a dynamic [reflow
root](LayoutOverview.md#reflow), allowing changes inside it to be reflowed without
reflowing its parent. `Element::GetBoundingClientRect()` can then leave that work
pending when the queried rectangle is unaffected. For example, changing text
inside a definite-size scroll container need not change an input beside it.

Independent reflow must preserve layout even without geometry queries. Skipping
a flush additionally requires that pending work cannot affect the queried
rectangle through layout dependencies, callbacks, or scroll adjustments.

## Admission and revalidation

Admission requires `layout.independent-scroll-reflow-roots.enabled` and the
existing `layout.dynamic-reflow-roots.enabled` preference. Query skipping
additionally requires
`layout.independent-scroll-reflow-roots.defer-geometry-queries`. Disabling the
dedicated preferences retains existing dynamic reflow roots.

`ScrollContainerFrame::Reflow()` records a candidate only when its parent provides
finite computed inline and block sizes and `MayUseIndependentReflowRoot()` accepts
the frame's style and the checks that do not depend on its ancestors. The pres
shell reads the admission preferences once per root reflow and passes the result
through the reflow input flags. Sizes involving anchor functions are excluded. When a clean candidate first stops dirty propagation,
`PresShell::FrameNeedsReflow()` checks the current preferences, style, ancestry,
and out-of-flow dependencies.
Ordinary parent reflows do not repeat that proof. A standalone root reflow reuses the
previous used size, so it cannot establish definiteness. Style and tree checks
conservatively exclude dependencies such as ancestor baselines, automatic minimum
sizes, fragmentation, and perspective-dependent scrollbar geometry.

Scroll anchoring does not restrict admission. After reflowing any reflow root,
`PresShell::DoReflow()` queues an anchor adjustment for every scroll container
above it, as a reflow from the root frame does. An ancestor whose anchor lies
inside the root therefore still adjusts its scroll position.

Out-of-flow descendants must reflow after their placeholders. Ordinary absolute
children belong to the inner scrolled frame. Escaping fixed-position boxes are
found through ancestor fixed-position containing blocks, accounting for anonymous
scrolled frames that own their outer frame's child lists. Canvas and viewport
lists are also checked because top-layer boxes can escape normal containing
blocks. This proof has a traversal budget: expensive cases retain normal reflow
boundaries rather than making admission or queries scan unbounded child lists.

`MayBeIndependentReflowRoot()` exposes the candidate hint;
`IsIndependentReflowRoot()` revalidates the current style and frame tree. Before
processing dirty roots, `RequeueInvalidIndependentReflowRoots()` revokes invalid
admission. It preserves any existing generic reflow-root eligibility; otherwise,
it requeues the work through the parent. `PresShell::FrameNeedsReflow()` validates
any clean enclosing root at which the requeued work stops.

The candidate hint records sizing evidence from a completed parent reflow. It is
distinct from `NS_FRAME_DYNAMIC_REFLOW_ROOT`, the scheduling bit also used by
generic dynamic roots. `ReflowInput` initializes that bit from generic eligibility;
the scroll container restores it after reflow for candidates. A candidate must
pass live validation before it stops dirty propagation or independently reflows.
Dirty-root revalidation asserts that the candidate has its scheduling bit.

| Check | What it establishes |
| --- | --- |
| `HasIndependentReflowRootStyle()` | The scroller's style can qualify. Size checks use the raw values to exclude anchor functions. |
| `IsPlainBlockFlowBox()` | A frame has the required outer display, writing mode, and resolved inline-size properties. Callers check its formatting context. |
| `CanBeDynamicReflowRoot()` | The frame qualifies for Gecko's existing dynamic reflow-root rules. |
| `ContentCanAffectAncestorIntrinsicSizes()` | Content changes may alter an ancestor's intrinsic inline size. |

Reflow boundaries and intrinsic-size invalidation have different requirements.
Auto and percentage widths can still expose content changes to ancestor intrinsic
sizing, even when reflow stops at the root. Their invalidation continues upward;
fixed inline sizes and inline-size containment retain the usual boundary. This
keeps intrinsic-size caches current if an ancestor later switches to
`width: max-content`.

## Geometry queries

`PresShell::FlushForBoundingClientRect()` requests a normal layout flush with an
optional geometry-query context. Parent documents always complete their layout
flush. In the queried document, `DoFlushLayout()` updates quotes and counters
before deciding whether to defer `ProcessReflowCommands()`. Rejected queries
continue through the same flush; they do not repeat style processing or parent
document traversal. Shared flush preparation and final scroll resnapping follow
the normal path.

`PresShell::TryDeferLayoutFlushForGeometryOf()` requires a clean queried frame
outside every pending reflow root, with every root still independently reflowable.
Nonlocal layout dependencies and pending work such as reflow callbacks, paint
unsuppression, or scroll adjustments force reflow-command processing. Registered
reflow observers also force reflow because their callbacks can change geometry.
DevTools features that register a reflow observer can therefore affect whether a
geometry-query bug reproduces.
Cheap root checks precede ancestry and out-of-flow scans. A 64-credit budget
bounds repeated validation between reflows. A successful deferral costs one
credit when a restyle, a reflow request, or a text change has occurred since
the previous deferral, and eight credits otherwise. The query flushes layout
when the remaining budget cannot cover its cost.

Nonzero scroll offsets are allowed. An admitted root retains its outer bounds
and clips its contents, so internal changes cannot alter an ancestor's scroll
range. A change to those bounds requires parent reflow, which the query checks
still reject. Scroll anchoring is a separate dependency: an ancestor can select
an anchor inside a nested scroller, and reflowing that scroller can then adjust
the ancestor's scroll position. A dirty root in a scroll anchor chain forces a
full flush, as do pending anchor selections or adjustments.

## Diagnostics and regression tests

`layout.independent-scroll-reflow-roots.verify` defaults to true in
`DEBUG` and `FUZZING` builds. It compares exact app-unit rectangles before and
after a full layout flush and crashes on a mismatch. Comparison also requires
the original frame, document, and shell to survive. The crash makes an incorrect
skip visible to debug CI and fuzzers. Verification drains pending work, so tests
of consecutive deferrals and performance measurements disable it.

Both sides of verification share reflow-root classification and intrinsic-size
invalidation. Tests therefore also check independently expected geometry and
rendering, including sizing, baselines, static positions, iframe resizing, and
scroll clamping. Comparisons with fresh layout cover perspective-dependent
scrollbars, and rendering tests cover roots losing eligibility without a geometry
query.
