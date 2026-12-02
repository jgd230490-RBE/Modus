"""
Every route line the product draws, in ONE table: colour, width, casing, side step, mark and key word, role by role and
surface by surface (27 Nov 2026, the route lines plan's group 1, `notes/route-lines-build-1126/README.md`).

WHAT IT IS
----------
The values here are TODAY's, read off the code on `main` e20c6f4 and moved here unchanged. Where two surfaces draw one
role two ways (the loaded leg is ink on the screens and dark blue on paper; the alternative is a grey on the public map
and another grey on Data → Routes), the table holds BOTH, named by surface: it records today, it does not tidy it. A
value that looks wrong stays as it is (see "Known oddities" at the end); changing a value is a decision, made on its
own branch with its own mockup.

WHO READS IT
------------
  * Python, by import: `route_map_export`, `export` (the route map export, the Route sheet, the collision evidence,
    the bulletin's printed map, the Look-ahead week sheet), `route_analysis_render`, `bulletin_doc` (the bulletin's
    web map), `clp_doc_pictures` (the CLP regional plan).
  * The two pages, through a GENERATED copy in two regions of each page, written by
    `backend/tools/route_line_styles_build.py` (run it after any change here; `--check` says whether a page is stale):
      - `// route-line-styles:begin` … `// route-line-styles:end`, the FIRST statement of the page's main script:
        `var ROUTE_LINE_STYLES = {…};` (the page's surfaces only). The map page reads `RLSP` (public_map), the app
        `RLS_R` (routes_map), `RLS_C` (commit_map), `RLS_S` (simulation_map).
      - `<!-- route-line-styles:css:begin -->` … `:css:end -->`, just before `</head>`: a style block of custom
        properties `--rl-<surface>-<role>-<field>` for every colour, read by the HTML key samples.
    Inline, so a page loads nothing new and cannot lose its lines to a request that fails; `test_route_line_styles.py`
    fails when a page's copy is stale.

THE SHAPE
---------
ROLES[role][surface] = spec. A spec is a flat dict: `color` (and `color_dark` where the screen's Dark ground draws
another), `width` (a number, or a Mapbox zoom ramp as a list), `casing` / `casing_dark` / `casing_width`, `opacity`,
`offset` (the side step: negative is left of travel on the screens, a positive page-point step on paper), `dash`,
`blur`, `key` (the words its key row says) and a few role-own fields named where they are used. SURFACES says what
each surface is and which page draws it.
"""

import json

# ---- the surfaces -------------------------------------------------------------------------------------------------
SURFACES = {
    # the screens (a light and a Dark ground each)
    "public_map":     {"what": "The public map (map/index.html)", "page": "map", "ground": "screen"},
    "routes_map":     {"what": "Data → Routes' map (frontend/index.html, RouteMap)", "page": "frontend", "ground": "screen"},
    "commit_map":     {"what": "The Dashboard's and the Look-ahead's map of the week (frontend/index.html, CommitMap)", "page": "frontend", "ground": "screen"},
    "simulation_map": {"what": "The Simulation's map (frontend/index.html, SimMap)", "page": "frontend", "ground": "screen"},
    # paper (PDF / PNG); light only
    "plan":           {"what": "The route map export, approved routes with no month (export._draw_plan_legs, route_map_export)", "page": None, "ground": "paper"},
    "route_sheet":    {"what": "The Route sheet and its diversion page (export._rs_*)", "page": None, "ground": "paper"},
    "route_analysis": {"what": "The Route analysis' maps, sections C, E and F (route_analysis_render)", "page": None, "ground": "paper"},
    "collision_map":  {"what": "The collision evidence's map, inset, key and charts (export, CE_*)", "page": None, "ground": "paper"},
    "bulletin":       {"what": "The bulletin's printed map and the route map export with a month (export, bulletin_doc)", "page": None, "ground": "paper"},
    "bulletin_web":   {"what": "The bulletin's web page map, SVG (bulletin_doc)", "page": None, "ground": "paper"},
    "week_sheet":     {"what": "The Look-ahead week sheet's map (export: a path over the supplier's picture, or the schematic)", "page": None, "ground": "paper"},
    "clp_regional":   {"what": "The CLP's regional plan (clp_doc_pictures)", "page": None, "ground": "paper"},
}

# the public map's leg ramps (the style.load handler's OFFSET_IN / WIDTH_CORE / WIDTH_CASING)
_PM_OFFSET = ["interpolate", ["linear"], ["zoom"], 7, -1, 12, -4, 14, -3, 17, 0]
_PM_CORE = ["interpolate", ["linear"], ["zoom"], 7, 1.1, 12, 2.6, 16, 4.6]
_PM_CASING = ["interpolate", ["linear"], ["zoom"], 7, 2.9, 12, 4.8, 16, 7]
# the band blues: ONE list, the bulletin's VOLUME_RAMP == the public map's CARBON_RAMP (11 Nov 2026, PR #278)
BAND_BLUES = ["#72A7FF", "#006AFD", "#0051C4", "#00388E", "#00215B"]
# 28 Nov 2026 (build S1, John's "CONTINUE AS RECCOMENDED" to notes/lines-language-map-mockup-1128): the public map's own
# values in the route-line language. Paper and BAND_BLUES are NOT changed here (band 1 #5590F2 waits: one list with paper).
_PM_ROUTE = "#0051C4"            # a route in use, no month on (light)
_PM_ROUTE_DARK = "#B0CDFF"       # and on a dark ground (step 4 of the measured Dark list; Q1)
_PM_GREY = "#7B7E85"             # ONE grey for what waits
_PM_GREY_DARK = "#8A8D93"
_PM_EDGE_DARK = "#141518"        # the edge under a line on a dark ground (Q6)
# the measured Dark list, palest = busiest (the screen only: paper is light)
BAND_BLUES_DARK = ["#4F84DB", "#699AEE", "#89B2FB", "#B0CDFF", "#DCE9FF"]
# the hollow empty leg: its two blue edges (the outer width) and the ground between them
_PM_HOLLOW_OUT = ["interpolate", ["linear"], ["zoom"], 7, 2.4, 12, 4.4, 16, 6.4]
_PM_HOLLOW_IN = ["interpolate", ["linear"], ["zoom"], 7, 0.9, 12, 2.0, 16, 3.4]

ROLES = {
    # ---- the approved network ------------------------------------------------------------------------------------
    "loaded_leg": {
        "what": "A route's loaded leg, out",
        # a FULL line in the route blue on the ground's edge; below one_line_zoom the pair is one line on the road (Q10)
        "public_map": {"color": _PM_ROUTE, "color_dark": _PM_ROUTE_DARK, "width": _PM_CORE, "offset": _PM_OFFSET,
                       "casing": "#ffffff", "casing_dark": _PM_EDGE_DARK, "casing_width": _PM_CASING, "cap": "round",
                       "one_line_zoom": 11, "thin_factor": 0.62, "key": "Loaded, out"},
        "routes_map": {"color": "#3A3C41", "color_dark": "#D4D6DA", "width": 3, "offset": ["interpolate", ["linear"], ["zoom"], 9, -2.2, 14, -4.5],
                       "casing": "#ffffff", "casing_dark": "#1F2024", "casing_width": 5, "casing_opacity": 0.85,
                       # the tab in focus leans the shared map (EMPHASIS): the legs' width and opacity, the casing's opacity
                       "emphasis": {"locations": {"width": 2, "opacity": 0.45, "casing_opacity": 0.30},
                                    "routes": {"width": 3, "opacity": 1.00, "casing_opacity": 0.85},
                                    "zones": {"width": 2, "opacity": 0.55, "casing_opacity": 0.35}},
                       "dim_factor": 0.3, "key": "Out"},
        # 28 Nov 2026 (S3, claude/lines-language-small; John's "Yes, as recommended" to the small maps' mockup Q1 to Q14):
        # the route blue, a FULL line; on a Dark map the Dark route blue (Q1) on a dark edge, the week map's own pair
        # (it no longer borrows the Routes map's Dark ink)
        "commit_map": {"color": "#0051C4", "color_dark": "#B0CDFF", "width": 4, "offset": ["interpolate", ["linear"], ["zoom"], 8, -1.5, 12, -4],
                       "casing": "#ffffff", "casing_dark": "#1F2024", "casing_width": 6.5, "casing_opacity": 0.9,
                       "key": "Out (loaded)", "key_today": "Today, out (loaded)", "key_height": 4},
        "plan": {"color": "#0051C4", "width": 2.2, "casing": "#ffffff", "casing_extra": 1.4, "offset": 1.5,
                 "keyline": "#1F2024", "keyline_extra": 0.4, "key": "Laden (out)"},
        "route_sheet": {"color": "#0051C4", "width": 2.8, "casing": "#ffffff", "casing_extra": 1.6, "offset": 1.8,
                        "key": "Loaded, A to B"},
        "route_analysis": {"color": "#0051C4", "width": 2.4, "width_section_f": 2.4, "key": "Out, loaded, A to B"},
    },
    "empty_leg": {
        "what": "A route's empty leg, back",
        # a HOLLOW line: two edges in the route blue (width = the outer) with the ground between (hollow_in)
        "public_map": {"color": _PM_ROUTE, "color_dark": _PM_ROUTE_DARK, "width": _PM_HOLLOW_OUT, "hollow_in": _PM_HOLLOW_IN,
                       "offset": _PM_OFFSET, "casing": "#ffffff", "casing_dark": _PM_EDGE_DARK, "cap": "round",
                       "key": "Empty, back"},
        "routes_map": {"color": "#8E9197", "color_dark": "#9A9DA3", "width": 3, "offset": ["interpolate", ["linear"], ["zoom"], 9, -2.2, 14, -4.5],
                       "casing": "#ffffff", "casing_dark": "#1F2024", "casing_width": 5, "casing_opacity": 0.85,
                       "key": "Back"},
        # 28 Nov 2026 (S3): a HOLLOW line in the same route blue: two thin blue edges (`width` across) with the ground's
        # colour inside (`hollow`, `hollow_width`), no white casing of its own
        "commit_map": {"color": "#0051C4", "color_dark": "#B0CDFF", "width": 4.6, "offset": ["interpolate", ["linear"], ["zoom"], 8, -1.5, 12, -4],
                       "hollow": "#ffffff", "hollow_dark": "#1F2024", "hollow_width": 1.8, "opacity": 1,
                       # the key shows the back leg only on the map of today (no "Back" row on the week's map); its sample
                       # is hollow too: `key_height` across, a `key_edge` blue edge (30 Nov 2026: read by the page, was typed)
                       "key_height": 5, "key_edge": 1.4, "key_today": "Today, back (empty)"},
        "plan": {"color": "#72A7FF", "width": 2.2, "casing": "#ffffff", "casing_extra": 1.4, "offset": 1.5,
                 "key": "Empty (return)"},
        "route_sheet": {"color": "#72A7FF", "width": 2.8, "casing": "#ffffff", "casing_extra": 1.6, "offset": 1.8,
                        "key": "Empty, back to A"},
        # the Route analysis draws the return 0.3 pt thinner than the loaded leg and 3 pt to its side
        "route_analysis": {"color": "#72A7FF", "thinner": 0.3, "offset": 3.0, "width_section_f": 2.1, "key": "Back, empty, B to A"},
    },
    "later_this_week": {
        "what": "The rest of this week's lines, faded, on the map of today",
        # 28 Nov 2026 (S3, Q5): the ONE grey for what waits, thinner, not paler
        "commit_map": {"color": "#7B7E85", "color_dark": "#8A8D93", "width": 2, "opacity": 1, "key": "Later this week", "key_height": 2},
    },
    "quiet_route": {
        "what": "A route with no lorries in the month on screen: one quiet line on the road, no side step",
        "public_map": {"color": _PM_GREY, "color_dark": _PM_GREY_DARK, "width": ["interpolate", ["linear"], ["zoom"], 7, 1, 12, 2, 16, 3.4],
                       "casing_width": ["interpolate", ["linear"], ["zoom"], 7, 2.6, 12, 4, 16, 5.6], "offset": 0},
    },
    "alternative": {
        "what": "Another option a route had",
        "public_map": {"color": _PM_GREY, "color_dark": _PM_GREY_DARK, "opacity": 1,
                       "width": ["interpolate", ["linear"], ["zoom"], 7, 0.6, 12, 1.2, 16, 2], "key": "An alternative, not in use"},
        "routes_map": {"color": "#8E9197", "color_dark": "#7D8087", "width": 2.4, "opacity": 1,
                       "casing": "#ffffff", "casing_dark": "#1F2024", "casing_width": 5.4, "key": "Alternative"},
        "collision_map": {"color": "#71717A", "width": 1.8},
    },
    "haul_stretch": {
        "what": "A leg's haul-road stretch: dots in the leg's own colour over a cut-out of the ground",
        "public_map": {"width": ["interpolate", ["linear"], ["zoom"], 7, 1.1, 12, 2.4, 16, 3.8], "dash": [0, 2.2],
                       "eraser": "#ffffff", "eraser_dark": _PM_EDGE_DARK},
        "route_sheet": {"width": 1.7, "gap": 4.4},
        "simulation_map": {"color": "#7C3AED", "app_var": "--chart-4", "width": 4, "dash": [1.5, 1], "key_width": 3,
                           "key": "Haul road (assigned speed)"},
    },
    "temporary_haul": {
        "what": "A temporary haul road",
        "public_map": {"color": "#C2790B", "width": ["interpolate", ["linear"], ["zoom"], 7, 1.2, 12, 2.6], "opacity": 0.55,
                       "key": "Temporary haul"},
    },
    # ---- the month's lorries -------------------------------------------------------------------------------------
    "month_line": {
        "what": "A route's line in the month on screen: one width, the band blues by count (Volume) or carbon",
        # color = the heat map Off (the route blue, Q2); bands_dark = the measured Dark list; round ends; a route picked:
        # the others at quiet_width on quiet_casing_width (thinner, never paler)
        "public_map": {"color": _PM_ROUTE, "color_dark": _PM_ROUTE_DARK, "bands": BAND_BLUES, "bands_dark": BAND_BLUES_DARK,
                       "no_value": _PM_GREY, "no_value_dark": _PM_GREY_DARK, "width": 4,
                       "casing": "#FFFFFF", "casing_dark": _PM_EDGE_DARK, "casing_width": 6.6, "cap": "round",
                       "quiet_width": 2.4, "quiet_casing_width": 4.6,
                       "council": "#A8A29E", "council_width": 2},
        "bulletin": {"bands": BAND_BLUES, "width": 2.2, "casing": "#1F2024", "casing_width": 3.4},
        "bulletin_web": {"bands": BAND_BLUES, "width": 5, "casing": "#1F2024", "casing_width": 7.5, "casing_opacity": 0.9},
        "plan": {"color": "#0051C4"},
        "clp_regional": {"bands": BAND_BLUES, "no_lines": "#9CA3AF", "no_lines_key": "No approved lines yet"},
    },
    "shared_section": {
        "what": "A road two or more routes share, in its summed colour, over the month's lines",
        "public_map": {"color": _PM_ROUTE, "casing": "#FFFFFF", "casing_dark": _PM_EDGE_DARK},
        "bulletin": {"width": 2.2, "casing": "#1F2024", "casing_width": 3.4},
    },
    "flow_arrow": {
        "what": "The month's arrowheads along a line (drifting while Play runs)",
        "public_map": {"fill": "#ffffff", "ring": "#00215B", "ring_width": 0.8, "gap": 90, "speed": 13,
                       "length": 5.2, "side": 2.7},   # length and side on a 5 px line; the page scales them to its width
    },
    # ---- picking and hovering ------------------------------------------------------------------------------------
    "pick": {
        "what": "The route picked: on the public map kept in the band of its own count inside a ring; the rest thinner",
        # 28 Nov 2026 (S1, Q9): an ink ring (white on Dark). On LIGHT a solid halo, no gap (solid_light); on Dark a clear
        # gap so the pale bands still read. With a month on, the pick is redrawn on the road: core_width in its band, then
        # the gap, then the ring; with no month the ring goes round the pair of legs (pair_span, by zoom).
        # dim_opacity 1: the others go thinner (loaded_leg thin_factor, month_line quiet_width), never paler.
        "public_map": {"color": "#1F2024", "color_dark": "#FFFFFF", "gap": "#FFFFFF", "gap_dark": _PM_EDGE_DARK,
                       "core_width": 5, "gap_width": 3, "ring_width": 1.8, "solid_light": True, "solid_width": 3,
                       "pair_span": ["interpolate", ["linear"], ["zoom"], 7, 9.6, 10, 10.8, 12, 13.4, 14, 12.4, 16, 9.4],
                       "offset": _PM_OFFSET, "dim_opacity": 1, "photo_quiet": 0.67, "photo_saturation": -0.35},
        "routes_map": {"color": "#0B4EA2", "color_dark": "#8AB4F8", "width": 3.4, "casing": "#ffffff", "casing_dark": "#1F2024",
                       "casing_width": 6.4, "halo": "#0B4EA2", "halo_opacity": 0.3,
                       "halo_width": ["interpolate", ["linear"], ["zoom"], 9, 11, 14, 16], "key": "Picked"},
    },
    "hover": {
        "what": "The route under the pointer on the public map",
        # half a ring: the ring's colour at half strength, no gap
        "public_map": {"color": "#1F2024", "color_dark": "#FFFFFF", "width": 9.6, "blur": 0, "opacity": 0.5, "opacity_dim": 0},
    },
    "in_use": {
        "what": "An open route's line in use, on Data → Routes",
        # in the legs' own pair (loaded_leg / empty_leg); its width is set to the tab's leg width (EMPHASIS) once drawn
        "routes_map": {"width": 3.2, "casing": "#ffffff", "casing_width": 6, "casing_opacity": 1},
    },
    "ruled_out_stretch": {
        "what": "The stretch of a limit that rules an option out, solid and dark on the option's line, on Data → Routes",
        "routes_map": {"color": "#1F2024", "color_dark": "#E6E7EA", "width": 7, "cap": "butt"},
    },
    "leg_arrow": {
        "what": "The chevrons along a leg on Data → Routes, the way it runs (white with the leg's colour round it)",
        "routes_map": {"fill": "#ffffff", "fill_dark": "#1F2024", "halo_width": 2, "spacing": 110,
                       "size": ["interpolate", ["linear"], ["zoom"], 9, 0.8, 14, 1.1],
                       "offset": ["interpolate", ["linear"], ["zoom"], 9, ["literal", [0, -5]], 14, ["literal", [0, -8]]]},
    },
    "not_routed": {
        "what": "A route the router could not work out, on Data → Routes",
        "routes_map": {"color": "#DC2626", "width": 2, "opacity": 0.9, "dash": [2, 2], "key": "No route found"},
    },
    # ---- the ways round ------------------------------------------------------------------------------------------
    "peak_hours_road": {
        "what": "A route's busy-hours road",
        # 28 Nov 2026 (S1): drawn as a line IN USE, on the road, in the band of its route's count (Off: the route blue),
        # a bar across each end (Q12), ONE plate "Lorries <from> to <to> only" (always when plate_max or fewer are on
        # screen, else for the picked route only: Q3)
        "public_map": {"color": _PM_ROUTE, "color_dark": _PM_ROUTE_DARK, "width": 4, "casing": "#ffffff",
                       "casing_dark": _PM_EDGE_DARK, "casing_width": 6.6, "plate_max": 3, "end_bar_size": 16,
                       "label": "#1F2024", "label_dark": "#F4F4F5", "label_halo": "#ffffff", "label_halo_dark": "#1F2024"},
        # drawn unseen (opacity 0); in its hours the frame shows it at on_opacity, and the main road's stretch it replaces
        # fades to main_faded_opacity (else the route's own opacity). 28 Nov 2026 (S3, Q9): the ONE grey at full strength,
        # no glow, no app token
        "simulation_map": {"color": "#7B7E85", "color_dark": "#8A8D93", "width": 2.6, "on_opacity": 1, "main_faded_opacity": 0.25,
                           "main_width": 2, "key_width": 3},
        "plan": {"color": "#3A3C41", "width": 1.2, "casing": "#ffffff", "casing_extra": 1.4, "key": "Busy-hours road"},
        "route_analysis": {"color": "#3A3C41", "width": 2.2, "offset": -7.0, "width_back": 1.8, "offset_back": -4.2},
    },
    "usual_road": {
        "what": "The usual road while a closure diverts a route: pale grey with crosses",
        # 28 Nov 2026 (S1): the one grey, ink crosses and a bar across each end
        "public_map": {"color": _PM_GREY, "color_dark": _PM_GREY_DARK, "casing": "#FFFFFF", "casing_dark": _PM_EDGE_DARK,
                       "x": "#1F2024", "x_dark": "#F5F5F6", "width": 2.6, "casing_width": 5, "x_every": 70, "x_size": 15},
        "routes_map": {"color": "#B4B6BA", "color_dark": "#6E7177", "casing": "#FFFFFF", "casing_dark": "#26282C",
                       "x": "#6B6E74", "x_dark": "#C9CBCF", "width": 2.6, "casing_width": 5, "x_every": 66, "x_size": 15},
        "route_analysis": {"color": "#71717A", "width": 1.8, "dash": [4, 3], "casing": "#ffffff", "casing_extra": 1.6,
                           "key": "The usual road"},
    },
    "way_round": {
        "what": "The way round a closure: amber rails (screens) or a soft amber edge (paper)",
        "public_map": {"color": "#D97706", "color_dark": "#FBBF24", "near_m": 25, "beyond": 1.7},
        "routes_map": {"color": "#F59E0B", "width": 10.5, "near_m": 30, "min_run_m": 150},
        # 28 Nov 2026 (S3, Q2): thin amber rails under today's leg, only on the stretches the server's route pieces say
        # differ from the main line (route_pieces.pieces, its own thresholds); `width` under the full leg, `width_back`
        # under the hollow one; square ends; a key row only while one is drawn
        "commit_map": {"color": "#D97706", "color_dark": "#FBBF24", "width": 9, "width_back": 7.4, "cap": "butt",
                       # its key sample: the rails `key_height` across with the full leg (`key_inset_height`, on a
                       # `key_inset_edge` edge) down its middle
                       "key": "Way round a closure", "key_height": 9, "key_inset_height": 4, "key_inset_edge": 1.25},
        "plan": {"color": "#F59E0B", "width": 7.0, "opacity": 0.5, "key": "Way round a closure"},
    },
    # ---- what is around a line (28 Nov 2026, S1) ---------------------------------------------------------------
    "edges": {
        "what": "Two edges on a photo, Streets and Outdoors: the white edge, then an ink hairline outside it",
        "public_map": {"hair_photo": "#101114", "hair_streets": "#3A3C41", "extra": 1.6, "hollow_white": 1.8},
    },
    "plate": {
        "what": "A plate by a line: one grey edge, a 6 px corner; a tint and blue words when its route is picked",
        "public_map": {"fill": "#FFFFFF", "fill_dark": "#1F2024", "edge": "#C6C8CC", "edge_dark": "#4B4D52",
                       "ink": "#1F2024", "ink_dark": "#E6E7EA", "ink_soft": "#44464B", "ink_soft_dark": "#C9CACE",
                       "on_fill": "#E7EDF6", "on_fill_dark": "#26324A",
                       "on_ink": "#0B4EA2", "on_ink_dark": "#8AB4F8", "corner": 6,
                       # 2 Dec 2026 (S1, John: "Yes, two lines"): on a screen narrower than narrow_below (CSS px) the closure
                       # plate's words break, the dates on a second line, and the plate slides sideways just far enough to sit
                       # screen_margin px inside the screen
                       "narrow_below": 768, "screen_margin": 8},
    },
    # ---- the rest ------------------------------------------------------------------------------------------------
    "holding_chevrons": {
        "what": "The run from a holding area to the gate (called forward): chevrons",
        "public_map": {"glyph": "›", "size": 18, "spacing": 34, "color": "#1F2024", "halo": "#FFFFFF", "halo_width": 1.2},
        "simulation_map": {"glyph": "›", "size": 18, "spacing": 34, "color": "#1F2024", "app_var": "--ink", "halo": "#FFFFFF", "halo_width": 1.2},
        "route_sheet": {"color": "#1F2024", "width": 1.1, "casing": "#ffffff", "casing_width": 2.6, "every": 11.0},
    },
    "abnormal_load": {
        "what": "An abnormal load's route",
        "public_map": {"color": "#BE185D", "width": ["interpolate", ["linear"], ["zoom"], 8, 1.6, 13, 3.2, 16, 4.4],
                       "casing": "#ffffff", "casing_width": ["interpolate", ["linear"], ["zoom"], 8, 3.8, 13, 5.4, 16, 6.6]},
    },
    "simulation_route": {
        "what": "A route on the Simulation's map, and the end of a lorry's run",
        # 28 Nov 2026 (S3, Q13, Q14): the ONE grey at full strength under the basemap's road names; the lorries carry the
        # blue (the design language's one exception to "Grey waits"); the route end to its gate dashed in the same grey
        "simulation_map": {"color": "#7B7E85", "color_dark": "#8A8D93", "width": 2, "opacity": 1, "key": "Route", "key_width": 2,
                           "end": "#7B7E85", "end_dark": "#8A8D93", "end_width": 1, "end_dash": [2, 2],
                           "end_key_width": 1.5, "end_key": "Route end to its gate"},
    },
    "simulation_lorry": {
        "what": "A lorry on the Simulation's map: the route blue, a full dot laden, a hollow ring empty (28 Nov 2026, S3)",
        # laden: a full dot in the route blue on the ground's edge; empty: the ground's colour ringed in the blue; held at a
        # holding area: a mid grey. Dark: the Dark list's 2nd step (#699AEE, Q10), not the pale route blue, so a dot holds
        # its contrast on the grey line; a concrete mixer keeps its own colour (--sim-mixer, not a route colour)
        "simulation_map": {"color": "#0051C4", "color_dark": "#699AEE", "empty_fill": "#FFFFFF", "empty_fill_dark": "#1F2024",
                           "held": "#62656B", "edge_width": 1.2, "ring_width": 2.2},
    },
    "collision_route": {
        "what": "The route on the collision evidence's map and inset (greys), and its own chart series",
        "collision_map": {"color": "#A9ABB0", "color_back": "#C6C8CC", "width": 2.6, "width_back": 2.2, "offset_back": 3.0,
                          "inset_width": 3.2, "inset_width_back": 2.6, "inset_offset_back": 3.6, "key_width": 2.6,
                          "chart": "#059669", "chart_alt2": "#7C3AED"},
    },
    "week_route": {
        "what": "A route on the Look-ahead week sheet: a path over the supplier's picture, or the schematic",
        "week_sheet": {"color": "#1F2024", "opacity": 0.9, "width": 3, "schematic_width": 1.4},
    },
}

# Known oddities, recorded and NOT changed (each is a decision for a later branch):
KNOWN_ODDITIES = [
    "band 1 of the band blues (#72A7FF) reads at about 2.4:1 on white",
    "the month's lines and the shared sections have square ends (no line-cap set), the legs round ones",
    "on the public map the alternative and the quiet route share #A9ABB0; on Data → Routes the alternative and the empty leg share #8E9197",
    "the loaded leg is ink on the screens and dark blue on paper (John, 26 Nov: \"Go with blue\" for paper)",
    "the bulletin's casing is ink (#1F2024) where the public map's is white",
    "the Simulation's haul road reads an app token (--chart-4) with a fallback (its busy-hours road no longer does, 28 Nov 2026)",
    "the Routes map's picked line is sign blue, the public map's picked line ink",
    "on Data → Routes the line in use is made 3.2 px wide, then set to the tab's leg width (3 on Routes) once drawn",
    "since 28 Nov 2026 (S3) the small app maps draw the route blue and the one grey while the Routes and public maps keep ink until S1 / S2",
]


# ---- the readers ----------------------------------------------------------------------------------------------------
def spec(role, surface):
    """The spec of one role on one surface (KeyError if that surface does not draw it)."""
    return ROLES[role][surface]


def get(role, surface, field):
    return ROLES[role][surface][field]


def surface_roles(surface):
    """{role: spec} for one surface, in the table's order."""
    return {r: v[surface] for r, v in ROLES.items() if surface in v}


def page_surfaces(page):
    return [s for s, v in SURFACES.items() if v["page"] == page]


def _css_name(surface, role, field):
    return "--rl-" + "-".join(x.replace("_", "-") for x in (surface, role, field))


_GEN = "GENERATED by backend/tools/route_line_styles_build.py from backend/route_line_styles.py; do not edit"


def page_data(page):
    """The data region written as the first statement of a page's main script: the page's surfaces, as JSON.
    `var`, so a harness that evaluates the script reads it as a global. Deterministic: compared byte for byte."""
    data = {s: surface_roles(s) for s in page_surfaces(page)}
    js = json.dumps(data, ensure_ascii=False, separators=(",", ":"))
    return f"// route-line-styles:begin ({_GEN})\nvar ROUTE_LINE_STYLES = {js};\n// route-line-styles:end"


def page_css(page):
    """The style region written in a page's head: a custom property for every colour field (the HTML key samples), and
    (30 Nov 2026, S3) for every number a key sample is drawn with (a field named `key_…` or `…_key_…`), in px."""
    props = []
    for s in page_surfaces(page):
        for r, sp in surface_roles(s).items():
            for f, v in sp.items():
                if isinstance(v, str) and (v.startswith("#") or v.startswith("rgba(")):
                    props.append(f"{_css_name(s, r, f)}:{v};")
                elif (f.startswith("key_") or "_key_" in f) and isinstance(v, (int, float)) and not isinstance(v, bool):
                    props.append(f"{_css_name(s, r, f)}:{v:g}px;")
    return (f"<!-- route-line-styles:css:begin ({_GEN}) -->\n"
            "<style id=\"route-line-styles\">html:root{" + "".join(props) + "}</style>\n"
            "<!-- route-line-styles:css:end -->")


def css_var(surface, role, field):
    """`var(--rl-…)` for a page's CSS (the property is in the generated style block)."""
    return f"var({_css_name(surface, role, field)})"


def all_colours():
    """Every colour string the table holds, upper case (the guard's list)."""
    out = set()

    def walk(v):
        if isinstance(v, str) and v.startswith("#"):
            out.add(v.upper())
        elif isinstance(v, (list, tuple)):
            for x in v:
                walk(x)
        elif isinstance(v, dict):
            for x in v.values():
                walk(x)
    walk(ROLES)
    return out
