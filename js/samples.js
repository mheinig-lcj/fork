// Sample content so the app has something to show before real cards are scanned.
// Remove it any time from More → Remove sample recipes.

export const SAMPLE_RECIPES = [
  {
    id: 'sample-biscuits',
    title: 'Buttermilk Biscuits',
    categories: ['Breads', 'Breakfast'],
    yield: 'Makes 12 biscuits',
    ingredients: [
      '2 cups all-purpose flour',
      '1 Tbsp baking powder',
      '1/2 tsp baking soda',
      '1 tsp salt',
      '1 tsp sugar',
      '1 stick cold butter, cubed',
      '3/4 cup buttermilk',
    ],
    steps: [
      'Heat oven to 450°F.',
      'Whisk flour, baking powder, baking soda, salt and sugar together.',
      'Cut in butter until it looks like coarse crumbs.',
      'Stir in buttermilk just until the dough comes together.',
      'Pat out 3/4 inch thick, cut with a floured glass, and bake 10–12 minutes until golden.',
    ],
    notes: 'Don\'t twist the cutter — press straight down so they rise tall.',
    source: { type: 'card', from: 'Sample recipe card' },
    images: [],
  },
  {
    id: 'sample-sloppy-joes',
    title: 'Sloppy Joes for a Crowd',
    categories: ['Main Dishes', 'Parties'],
    yield: 'Serves 8',
    ingredients: [
      '2 lb ground beef',
      '1 onion, chopped',
      '1 green pepper, chopped',
      '1 cup ketchup',
      '2 Tbsp brown sugar',
      '1 Tbsp yellow mustard',
      '1 Tbsp Worcestershire sauce',
      '8 hamburger buns',
    ],
    steps: [
      'Brown the beef with the onion and green pepper; drain.',
      'Stir in ketchup, brown sugar, mustard and Worcestershire.',
      'Simmer 20 minutes, stirring now and then. Serve on buns.',
    ],
    notes: 'Holds well in a slow cooker on low for open houses.',
    source: { type: 'card', from: 'Sample recipe card' },
    images: [],
  },
  {
    id: 'sample-lemon-bars',
    title: 'Lemon Bars',
    categories: ['Desserts', 'Bars'],
    yield: 'Makes 24 bars',
    ingredients: [
      'Crust:',
      '2 cups all-purpose flour',
      '1/2 cup powdered sugar',
      '1 cup butter, softened',
      'Filling:',
      '4 eggs',
      '1 1/2 cups sugar',
      '1/4 cup all-purpose flour',
      '1/2 cup lemon juice',
    ],
    steps: [
      'Heat oven to 350°F. Mix crust ingredients and press into a 9x13 pan.',
      'Bake crust 18–20 minutes until lightly golden.',
      'Beat eggs, sugar, flour and lemon juice; pour over the hot crust.',
      'Bake 20–25 minutes more until set. Cool, dust with powdered sugar, and cut.',
    ],
    notes: '',
    source: { type: 'card', from: 'Sample recipe card' },
    images: [],
  },
];

export const SAMPLE_EVENTS = [
  {
    id: 'sample-event-grad',
    name: "Helen's Graduation Open House",
    date: '2026-05-30',
    notes: 'Sample event — about 60 guests.',
    items: [
      { recipeId: 'sample-sloppy-joes', scale: 3, notes: 'Tripled it in two slow cookers. Ran out around 3pm — make 4x next time.' },
      { recipeId: 'sample-lemon-bars', scale: 2, notes: 'Two pans was plenty.' },
    ],
  },
];
