export const DEFAULTS = {
    version: 1,
    reducedFade: 0.15,
    feels: {
        default: {
            describe: "The kit default: fast and smooth, a bounce you feel more than see.",
            stagger: 0.025,
            moves: {
                tap: { visualDuration: 0.1, bounce: 0.05, amount: 0.97, reduced: "instant" },
                enter: { visualDuration: 0.25, bounce: 0.05, reduced: "fade" },
                exit: { visualDuration: 0.15, bounce: 0, reduced: "fade" },
                move: { visualDuration: 0.25, bounce: 0.05, reduced: "fade" },
                attention: { visualDuration: 0.2, bounce: 0.05, amount: 1.08, reduced: "instant" },
                celebrate: { visualDuration: 0.35, bounce: 0.05, reduced: "fade" },
            },
        },
    },
};
