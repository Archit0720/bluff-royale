import random


_MULTIWORD_PROMPTS = frozenset(
    " ".join(phrase.split()).casefold()
    for phrase in """
    solar system|galaxy cluster|black hole|crescent moon|full moon|solar eclipse|
    lunar eclipse|shooting star|north star|space station|rocket ship|space shuttle|
    launch pad|big dipper|milky way|asteroid belt|ring system|space capsule|
    moon landing|dwarf planet|star map|mountain range|salt flat|sand dune|ice sheet|
    sea cave|sea stack|rock arch|lava field|glacier valley|hot spring|river bank|
    coral reef|brain coral|sea anemone|sea cucumber|sea turtle|sea snake|
    great white shark|hammerhead shark|whale shark|manta ray|giant squid|hermit crab|
    sea star|sea urchin|moray eel|blue whale|humpback whale|sea otter|sea lion|
    poison dart frog|monarch butterfly|rhinoceros beetle|stag beetle|praying mantis|
    walking stick|fruit fly|four leaf clover|sweet potato|brussels sprouts|
    green bean|bell pepper|chili pepper|butternut squash|acorn squash|french fries|
    onion ring|fish and chips|fish taco|butter chicken|tomato soup|noodle soup|
    chicken soup|caesar salad|fruit salad|potato salad|macaroni and cheese|
    grilled cheese|french toast|fried chicken|roast chicken|mashed potato|
    baked potato|apple pie|birthday cake|chocolate cake|ice cream sundae|
    cotton candy|frying pan|baking tray|muffin tin|cutting board|chef knife|
    paring knife|bread knife|wooden spoon|slotted spoon|potato masher|garlic press|
    cheese grater|vegetable peeler|bottle opener|measuring cup|measuring spoon|
    kitchen scale|salad spinner|mortar and pestle|pepper mill|salt shaker|
    dish towel|wine glass|drinking glass|coffee mug|food container|cookie jar|
    toaster oven|microwave oven|coffee maker|espresso machine|rice cooker|
    slow cooker|pressure cooker|waffle iron|sandwich maker|cordless drill|
    electric screwdriver|circular saw|wood chisel|spirit level|tape measure|
    utility knife|box cutter|bolt cutter|pipe wrench|crowbar|pry bar|staple gun|
    glue gun|paint roller|putty knife|wheelbarrow|workbench|safety goggles|hard hat|
    tool belt|claw hammer|needle nose pliers|wire cutters|socket wrench|
    adjustable wrench|carpenter's square|lawn mower|pickup truck|dump truck|
    fire truck|police car|tow truck|school bus|city bus|double decker bus|coach bus|
    camper van|delivery van|cement mixer|freight train|steam locomotive|
    passenger train|subway train|cable car|cruise ship|fishing boat|hot air balloon|
    horse drawn carriage|leather jacket|trench coat|winter coat|wedding dress|
    school uniform|chef's hat|baseball cap|cowboy hat|sun hat|full length mirror|
    rain boots|running shoes|roller skates|tennis racket|badminton racket|
    baseball bat|cricket bat|hockey stick|soccer ball|basketball hoop|golf ball|
    golf club|bowling ball|bowling pin|punching bag|mountain biking|field hockey|
    ice hockey|table tennis|ping pong|american football|figure skating|
    speed skating|rock climbing|mountain climbing|long jump|pole vault|shot put|
    golf flag|board game|chess set|playing cards|police officer|construction worker|
    bus driver|train conductor|taxi driver|truck driver|mail carrier|delivery driver|
    park ranger|tour guide|restaurant server|post office|train station|bus station|
    fire station|police station|swimming pool|shopping mall|office building|
    apartment building|art gallery|concert hall|opera house|power station|
    water tower|clock tower|suspension bridge|drawbridge|great wall of china|
    statue of liberty|eiffel tower|taj mahal|big ben|northern lights|southern lights|
    aurora borealis|aurora australis|thunderstorm|lightning bolt|dust storm|
    sand storm|heat wave|cold snap|snowflake|snow storm|hail storm|tidal wave|
    storm surge|volcanic eruption|lava flow|double rainbow|funnel cloud|red giant|
    white dwarf|neutron star|mars rover|lunar lander|astronaut helmet|moon rock|
    solar flare|space probe|planetarium|solar panel|wind turbine|circuit board|
    light bulb|electric motor|weather vane|rain gauge|spring scale|balance scale|
    dna double helix|plant cell|animal cell|dinosaur fossil|dinosaur skeleton|
    test tube|graduated cylinder|petri dish|magnifying glass|x ray machine|
    skeleton model|microscope slide|weather station|wall clock|grandfather clock|
    coffee table|dining table|bedside table|office chair|rocking chair|dining chair|
    bunk bed|chest of drawers|alarm clock|desk lamp|floor lamp|picture frame|
    coat rack|shoe rack|laundry basket|clothesline|vacuum cleaner|ceiling fan|
    air conditioner|remote control|power strip|maple tree|pine tree|palm tree|
    willow tree|birch tree|apple tree|cherry tree|coconut palm|bonsai tree|pine cone|
    rose bush|tomato plant|sunflower seed|bird feeder|watering can|garden hose|
    flower pot|plant pot|garden gnome|pencil sharpener|paper clip|glue stick|
    hole punch|report card|graduation cap|paper crane|paper airplane|paper boat|
    paper lantern|sewing machine|spool of thread|printing press|photo album|
    toy soldier|toy car|toy train|building blocks|action figure|jigsaw puzzle|
    puzzle piece|spinning top|jack in the box|rocking horse|toy drum|toy dinosaur|
    rubik's cube|bubble wand|soap bubbles|party hat|birthday candle|gift box|
    wrapped present|party popper|magic wand|magic carpet|crystal ball|wishing well|
    treasure chest|treasure map|dragon egg|magic potion|spell book|wizard hat|
    fairy godmother|gingerbread house|golden harp|glass slipper|three little pigs|
    big bad wolf|red riding hood|seven league boots|sword in the stone|round table|
    magic ring
    |mountain pass|river valley|river delta|sea level|fire whirl|dust devil|ice storm|
    rain cloud|black bear|polar bear|red panda|flying fox|prairie dog|guinea pig|
    blue jay|barn owl|snowy owl|bird of paradise|electric eel|blue tang|leaf insect|
    ice cube tray|baking sheet|coffee filter|dress shirt|bow tie|garden shed|
    tree frog|fruit fly|red panda|sea horse|sea dragon|electric guitar|bass drum|
    paper bag|sleeping bag|bean bag chair|dining room|living room|bedroom door|
    fire escape|fire hydrant|traffic light|street lamp|stop sign|parking meter|
    road sign|mailbox|picnic table|camping tent|tent pole|life jacket|life ring|
    diving mask|snorkel mask|swim fins|scuba tank|parachute|hot dog|ice lolly|
    frozen yogurt|cinnamon roll|pancake stack|fortune cookie|soup spoon|tea kettle|
    kitchen knife|ice cream cone|candy cane|gingerbread man|lemonade stand|
    wind chime|bird bath|garden fork|hand trowel|garden rake|garden shovel|
    flower bed|vegetable garden|plant nursery|watering hose|garden bench|
    mountain goat|sea eagle|eagle ray|sting ray|blue heron|great horned owl|
    red tailed hawk|snow leopard|red fox|gray wolf|black panther|polar fox|
    prairie chicken|sea bird|song bird|honey bee|bumble bee|fire ant|black widow|
    brown bear|grizzly bear|sun bear|black rhino|white rhino|blue morpho|
    monarch caterpillar|king cobra|coral snake|garden snake|garter snake|
    glass frog|tree snake|sea horse|paper wasp|killer whale|pilot whale|
    bottle nose dolphin|sea sponge|sea butterfly|moon jellyfish|blue crab|
    king crab|snow crab|ghost crab|horseshoe crab|hermit crab|sugar glider|
    flying squirrel|red squirrel|gray squirrel|mountain lion|sea cow|wild boar|
    water buffalo|cape buffalo|polar hare|snow hare|field mouse|house mouse|
    sugar cane|maple syrup|olive oil|peanut butter|chocolate chip cookie|
    fortune teller|firework rocket|hot air balloon|weather balloon|rescue helicopter|
    cargo ship|container ship|sailing ship|row boat|life boat|fire engine|
    police cruiser|ice cream truck|garbage truck|snow plow|road roller|cargo plane|
    fighter jet|glider plane|biplane pilot|air traffic controller|rocking horse|
    roman helmet|knight's helmet|welding helmet|diving helmet|space helmet
    """.split("|")
    if phrase.strip()
)
_STOPWORDS = frozenset({"a", "an", "and", "of", "the", "in", "on", "to", "that"})
_FRAGMENT_PROMPTS = frozenset(
    {
        "big", "blue", "brown", "double", "flying", "french", "golden",
        "gray", "green", "great", "high", "hot", "lunar", "north", "red",
        "silver", "solar", "south", "white", "wooden", "yellow",
    }
)


def _parse_words(source):
    tokens = source.split()
    words = []
    index = 0
    while index < len(tokens):
        phrase = None
        max_length = min(5, len(tokens) - index)
        for length in range(max_length, 1, -1):
            candidate = " ".join(
                token.casefold() for token in tokens[index:index + length]
            )
            if candidate in _MULTIWORD_PROMPTS:
                phrase = candidate
                break
        if phrase:
            words.append(phrase)
            index += len(phrase.split())
            continue
        word = tokens[index].casefold()
        if word not in _STOPWORDS and word not in _FRAGMENT_PROMPTS:
            words.append(word)
        index += 1
    return tuple(words)


_CATEGORIES = (
    (
        "A celestial object, event, or place beyond Earth's atmosphere.",
        "Think of the objects and patterns people study in space.",
        """
        solar system galaxy constellation black hole nebula comet asteroid meteor
        meteorite moon crescent moon full moon eclipse solar eclipse lunar eclipse
        planet Mercury Venus Earth Mars Jupiter Saturn Uranus Neptune Pluto star
        shooting star North Star satellite space station rocket astronaut spacesuit
        telescope observatory orbit crater Milky Way Big Dipper Orion zodiac rocket
        ship space shuttle launch pad alien UFO space probe rover Mars rover lunar
        lander astronaut helmet moon rock sunspot solar flare aurora Northern Lights
        Southern Lights galaxy cluster star cluster supernova red giant white dwarf
        neutron star asteroid belt ring system space capsule spacewalk moon landing
        rocket booster planetary rings dwarf planet star map
        """,
    ),
    (
        "A natural feature found on Earth's surface.",
        "Picture the shapes made by land, rock, and flowing water.",
        """
        mountain volcano island peninsula valley canyon ravine cliff plateau mesa
        butte hill mountain range foothill plain prairie grassland savanna desert
        oasis dune sand dune salt flat badlands cave cavern grotto sinkhole crater
        glacier iceberg ice sheet fjord bay gulf inlet cove harbor strait channel
        river stream creek brook waterfall rapids delta estuary tributary spring
        hot spring geyser lake pond lagoon marsh swamp wetland riverbank shoreline
        beach coast coral reef atoll archipelago peninsula isthmus waterfall basin
        watershed cliff face sea cave sea stack rock arch canyon rim mountain pass
        glacier valley lava field geyser basin
        """,
    ),
    (
        "A kind of weather or a dramatic natural event.",
        "Think of what the sky and atmosphere can do.",
        """
        rainbow thunderstorm lightning bolt thunder snowstorm blizzard hailstorm
        tornado hurricane cyclone typhoon dust storm sandstorm monsoon drought
        heatwave cold snap fog mist dew frost icicle snowflake avalanche landslide
        earthquake tsunami tidal wave whirlpool waterspout fire whirl wildfire
        solar flare aurora borealis aurora australis cloud rainbow double rainbow
        cirrus cloud cumulus cloud thundercloud wind gust breeze tornado funnel
        cloud lightning storm downpour drizzle sleet freezing rain snowdrift
        snow squall meteor shower eclipse aftershock geyser eruption volcanic
        eruption lava flow mudslide sinkhole storm surge tidal bore
        """,
    ),
    (
        "A mammal: an animal that breathes air and feeds its young milk.",
        "Think of a familiar furry or large land animal.",
        """
        elephant giraffe lion tiger leopard cheetah jaguar panther wolf fox coyote
        hyena bear polar bear panda koala kangaroo wallaby wombat rabbit hare
        squirrel chipmunk beaver otter badger skunk raccoon deer moose elk reindeer
        bison buffalo yak camel llama alpaca horse pony donkey zebra rhinoceros
        hippopotamus gorilla chimpanzee orangutan baboon lemur sloth anteater
        armadillo hedgehog porcupine bat mouse rat hamster guinea pig prairie dog
        meerkat mongoose weasel ferret seal sea lion walrus dolphin whale orca
        blue whale humpback whale manatee dugong platypus opossum
        """,
    ),
    (
        "A bird, often recognized by its beak, wings, or call.",
        "Picture a bird in flight, at a nest, or near water.",
        """
        eagle bald eagle hawk falcon owl barn owl snowy owl crow raven magpie
        blue jay cardinal robin sparrow finch canary goldfinch parrot macaw
        cockatoo parakeet toucan hummingbird woodpecker pelican flamingo heron
        egret stork crane swan goose duck mallard penguin ostrich emu cassowary
        peacock turkey chicken rooster hen quail pheasant grouse dove pigeon
        seagull albatross puffin kingfisher loon cormorant ibis vulture condor
        swallow swift chickadee oriole blackbird starling mockingbird nightingale
        bluebird kiwi bird of paradise secretary bird
        """,
    ),
    (
        "A creature that lives in the sea or along the ocean floor.",
        "Imagine something swimming, crawling, or drifting underwater.",
        """
        shark great white shark hammerhead shark whale shark stingray manta ray
        octopus squid giant squid cuttlefish jellyfish sea turtle sea snake seahorse
        starfish sea star sea urchin sea cucumber crab hermit crab lobster crayfish
        shrimp prawn barnacle clam oyster mussel scallop abalone nautilus coral
        brain coral sea anemone sponge eel moray eel swordfish sailfish tuna
        clownfish angelfish pufferfish blowfish lionfish goldfish guppy seahorse
        sea otter sea lion seal walrus manatee dugong dolphin orca narwhal beluga
        humpback whale blue whale krill plankton lanternfish anglerfish parrotfish
        barracuda marlin blue tang
        """,
    ),
    (
        "A reptile, amphibian, or small crawling creature.",
        "Look for scales, a shell, wings, or many tiny legs.",
        """
        crocodile alligator tortoise turtle sea turtle iguana chameleon gecko
        komodo dragon python boa constrictor cobra rattlesnake viper anaconda
        lizard skink salamander newt frog tree frog bullfrog toad poison dart frog
        axolotl caecilian butterfly monarch butterfly moth caterpillar firefly
        ladybug beetle scarab rhinoceros beetle stag beetle grasshopper cricket
        praying mantis dragonfly damselfly bee bumblebee wasp hornet ant termite
        mosquito fly housefly fruit fly horsefly spider tarantula scorpion tick
        centipede millipede snail slug earthworm leech cockroach cicada stick
        insect leaf insect walking stick
        """,
    ),
    (
        "A fruit or vegetable grown for food.",
        "Think of colorful produce found in a garden or market.",
        """
        apple pear peach plum nectarine apricot cherry strawberry blueberry
        raspberry blackberry cranberry gooseberry grape watermelon cantaloupe
        honeydew melon pineapple mango papaya banana coconut kiwi lemon lime
        orange tangerine grapefruit pomegranate avocado fig date persimmon guava
        passion fruit dragon fruit lychee star fruit jackfruit durian breadfruit
        tomato potato sweet potato yam carrot parsnip beet radish turnip rutabaga
        onion garlic shallot leek scallion cabbage red cabbage cauliflower broccoli
        brussels sprouts lettuce spinach kale arugula celery cucumber zucchini
        eggplant bell pepper chili pepper jalapeno pumpkin squash butternut squash
        acorn squash corn pea green bean asparagus artichoke okra mushroom
        """,
    ),
    (
        "A prepared food or dish served as a meal or treat.",
        "Picture a dish you might order, cook, or share.",
        """
        pizza hamburger cheeseburger hot dog sandwich grilled cheese taco burrito
        quesadilla enchilada nachos sushi sashimi ramen pho dumpling spring roll
        fried rice noodles spaghetti lasagna ravioli macaroni and cheese pancake
        waffle french toast omelet scrambled eggs fried egg boiled egg bacon
        sausage meatball roast chicken fried chicken chicken soup tomato soup
        noodle soup salad Caesar salad fruit salad potato salad coleslaw french
        fries mashed potato baked potato onion ring fish and chips fish taco sushi
        roll curry butter chicken samosa dosa biryani naan falafel hummus kebab
        meatloaf roast beef steak barbecue ribs chili stew pot pie shepherd's pie
        paella risotto fondue pancake stack ice cream sundae milkshake smoothie
        cupcake birthday cake chocolate cake cookie brownie donut pretzel popcorn
        cotton candy lollipop pie apple pie cheesecake pudding
        """,
    ),
    (
        "An object or appliance commonly used to prepare food.",
        "Imagine what you would reach for in a kitchen.",
        """
        frying pan saucepan stockpot kettle teapot wok skillet baking tray muffin
        tin cake pan rolling pin cutting board chef knife paring knife bread knife
        cleaver spatula whisk ladle wooden spoon slotted spoon tongs potato masher
        garlic press cheese grater vegetable peeler can opener bottle opener
        corkscrew measuring cup measuring spoon kitchen scale colander sieve
        strainer funnel mixing bowl salad spinner mortar and pestle pepper mill
        salt shaker spice rack apron oven mitt potholder dish towel tablecloth
        placemat plate bowl cereal bowl teacup coffee mug wine glass drinking glass
        pitcher carafe thermos lunchbox food container jar cookie jar breadbox
        toaster toaster oven microwave oven stove refrigerator freezer dishwasher
        blender food processor coffee maker espresso machine rice cooker slow
        cooker pressure cooker waffle iron sandwich maker ice cube tray
        """,
    ),
    (
        "A hand tool or piece of equipment used to build or repair something.",
        "Think of a toolbox, workshop, or construction site.",
        """
        hammer claw hammer mallet screwdriver Phillips screwdriver wrench spanner
        socket wrench adjustable wrench pliers needle-nose pliers wire cutters
        handsaw hacksaw jigsaw circular saw drill power drill cordless drill
        electric screwdriver chisel wood chisel plane file rasp rasping tool
        sandpaper measuring tape tape measure ruler level spirit level square
        carpenter's square utility knife box cutter scissors shears bolt cutter
        pipe wrench allen key hex key crowbar pry bar nail gun staple gun glue gun
        caulking gun paintbrush paint roller putty knife trowel shovel spade rake
        hoe pickaxe axe hatchet wheelbarrow ladder stepladder workbench vise clamp
        C-clamp soldering iron welding mask safety goggles hard hat tool belt
        toolbox plunger wrench set
        """,
    ),
    (
        "A vehicle or machine used for travel or transport.",
        "Picture a way to get from one place to another.",
        """
        bicycle tricycle unicycle scooter skateboard roller skates wagon
        wheelbarrow motorcycle moped car taxi limousine sports car race car
        pickup truck dump truck fire truck ambulance police car tow truck school
        bus city bus double-decker bus coach bus minivan camper van delivery van
        tractor bulldozer excavator crane road roller cement mixer forklift train
        steam locomotive freight train subway train tram cable car monorail
        passenger train sailboat rowboat canoe kayak paddleboard speedboat
        fishing boat ferry cruise ship submarine yacht jet ski hovercraft
        airplane jet airliner biplane helicopter seaplane hot air balloon glider
        hang glider rocket space shuttle snowmobile dogsled sleigh horse-drawn
        carriage rickshaw tuk-tuk
        """,
    ),
    (
        "An item of clothing, footwear, or something worn as an accessory.",
        "Think of something people wear for comfort, weather, or style.",
        """
        T-shirt shirt blouse sweater cardigan hoodie jacket leather jacket raincoat
        trench coat parka winter coat vest waistcoat suit tuxedo dress wedding
        dress skirt kilt jeans trousers shorts overalls leggings pajamas bathrobe
        swimsuit bikini wetsuit uniform school uniform chef's hat lab coat apron
        scarf necktie bow tie belt suspenders gloves mittens wool hat beanie
        baseball cap cowboy hat sun hat helmet crown tiara headband hair clip
        sunglasses eyeglasses goggles watch wristwatch bracelet necklace pendant
        locket earrings ring brooch handbag backpack purse wallet briefcase
        suitcase umbrella socks stockings tights sneakers running shoes boots
        rain boots sandals flip-flops slippers high heels loafers roller skates
        """,
    ),
    (
        "A musical instrument or an object used to make music.",
        "Imagine its shape and how a musician plays it.",
        """
        piano grand piano upright piano keyboard organ accordion synthesizer
        guitar acoustic guitar electric guitar bass guitar ukulele banjo mandolin
        violin viola cello double bass harp zither sitar tambura erhu trumpet
        trombone tuba French horn saxophone alto saxophone clarinet oboe bassoon
        flute piccolo recorder harmonica bagpipes didgeridoo drum snare drum bass
        drum bongo conga timpani tambourine triangle cymbals xylophone marimba
        vibraphone glockenspiel steelpan maracas castanets cowbell music box
        tuning fork metronome microphone turntable record player
        """,
    ),
    (
        "A sport, game, or piece of sporting equipment.",
        "Picture a player, playing field, or the equipment used.",
        """
        soccer football basketball baseball softball tennis badminton volleyball
        table tennis ping-pong golf hockey ice hockey field hockey cricket rugby
        American football bowling boxing wrestling fencing archery gymnastics
        figure skating speed skating skiing snowboarding surfing skateboarding
        cycling mountain biking swimming diving water polo rowing sailing canoeing
        fishing rock climbing mountain climbing hiking marathon sprint hurdles
        long jump pole vault high jump shot put javelin discus golf club tennis
        racket badminton racket baseball bat cricket bat hockey stick soccer ball
        basketball hoop bowling ball bowling pin golf ball golf flag skateboard
        surfboard skis snowboard ice skate boxing glove punching bag chess
        checkers dominoes playing cards board game dartboard
        """,
    ),
    (
        "A job or person who provides a useful service.",
        "Think of someone you might meet at work, school, or in your community.",
        """
        teacher doctor nurse dentist surgeon veterinarian firefighter police
        officer detective paramedic pilot astronaut captain sailor chef baker
        farmer gardener carpenter plumber electrician mechanic engineer architect
        builder construction worker scientist chemist biologist astronomer
        geologist artist painter sculptor photographer musician singer dancer
        actor writer author journalist librarian lawyer judge mail carrier
        delivery driver bus driver train conductor taxi driver truck driver
        fisherman tailor barber hairdresser florist shopkeeper cashier waiter
        waitress restaurant server receptionist cleaner janitor coach referee
        lifeguard park ranger zookeeper tour guide magician clown detective
        """,
    ),
    (
        "A building, landmark, or place people can visit.",
        "Picture a recognizable structure or a place with a purpose.",
        """
        house cottage cabin log cabin treehouse igloo tent castle palace fortress
        lighthouse windmill watermill barn stable garage greenhouse school
        library museum art gallery aquarium zoo hospital fire station police
        station post office train station bus station airport harbor marina
        stadium arena gymnasium swimming pool theater cinema concert hall opera
        house restaurant cafe bakery grocery store supermarket shopping mall
        skyscraper office building apartment building hotel motel hostel factory
        warehouse power station water tower clock tower church cathedral mosque
        temple pagoda synagogue monastery bridge suspension bridge drawbridge
        tunnel dam aqueduct pyramid Sphinx Colosseum Eiffel Tower Statue of Liberty
        Big Ben Taj Mahal Great Wall of China
        """,
    ),
    (
        "A scientific object, experiment, or tool used to study the world.",
        "Imagine what a scientist might observe, measure, or investigate.",
        """
        microscope telescope magnifying glass binoculars thermometer barometer
        compass beaker test tube flask graduated cylinder petri dish microscope
        slide skeleton model globe planetarium solar panel wind turbine battery
        magnet electromagnet prism kaleidoscope periscope sundial hourglass
        seismograph stethoscope X-ray machine skeleton DNA double helix atom
        molecule cell plant cell animal cell volcano model dinosaur fossil
        dinosaur skeleton geode crystal gemstone laboratory lab coat safety
        goggles Bunsen burner centrifuge balance scale spring scale pulley lever
        inclined plane circuit board light bulb electric motor generator solar
        system model microscope lens telescope lens weather vane rain gauge
        anemometer compass rose
        """,
    ),
    (
        "A useful object commonly found in a home.",
        "Look around a room for something people use every day.",
        """
        sofa couch armchair rocking chair recliner beanbag chair stool dining
        chair office chair desk coffee table dining table bedside table bookshelf
        bookcase cabinet dresser wardrobe chest of drawers bed bunk bed crib
        mattress pillow blanket quilt duvet bedsheet alarm clock wall clock
        grandfather clock lamp desk lamp floor lamp chandelier candle candlestick
        mirror full-length mirror picture frame painting rug carpet doormat curtain
        blinds window door key lock doorknob coat rack shoe rack hanger laundry
        basket clothesline iron ironing board vacuum cleaner broom dustpan mop
        bucket sponge duster trash can recycling bin fan ceiling fan air
        conditioner heater radiator telephone remote control television radio
        speaker headphones computer laptop tablet keyboard mouse printer router
        charger power strip flashlight battery
        """,
    ),
    (
        "A plant, flower, tree, or object used in a garden.",
        "Think of something growing outdoors or a gardener's equipment.",
        """
        rose tulip daisy sunflower lily orchid daffodil marigold poppy violet
        lavender hibiscus lotus cherry blossom dandelion buttercup bluebell
        carnation peony chrysanthemum hydrangea iris jasmine magnolia pansy
        petunia snapdragon poinsettia cactus saguaro cactus aloe vera bamboo
        fern moss ivy clover four-leaf clover oak tree maple tree pine tree palm
        tree willow tree birch tree apple tree cherry tree coconut palm sequoia
        redwood bonsai tree acorn pine cone mushroom Venus flytrap pitcher plant
        rose bush hedge vine tomato plant sunflower seed bird feeder watering
        can watering can garden hose sprinkler wheelbarrow flowerpot plant pot
        seed packet garden gnome
        """,
    ),
    (
        "An object or activity connected to school, art, or creative work.",
        "Picture a classroom, studio, or something made by hand.",
        """
        pencil pen fountain pen marker crayon colored pencil paintbrush watercolor
        paint palette easel canvas sketchbook notebook textbook dictionary
        chalk chalkboard whiteboard ruler protractor compass scissors glue stick
        glue bottle paper clip stapler staple remover hole punch calculator
        abacus backpack school desk chalkboard eraser pencil sharpener lunch bag
        globe map atlas graduation cap diploma report card school bus art class
        pottery clay vase sculpture origami paper crane paper airplane paper boat
        paper lantern collage mosaic stained glass knitting needles yarn crochet
        hook sewing machine needle thread thimble button zipper spool of thread
        loom embroidery hoop scrapbook camera film roll photo album typewriter
        printing press
        """,
    ),
    (
        "A toy, party object, or familiar item used for play.",
        "Think of something made for fun, a celebration, or a game.",
        """
        teddy bear doll puppet marionette toy soldier toy car toy train building
        blocks toy robot jigsaw puzzle puzzle piece spinning top yo-yo kite
        frisbee hula hoop jump rope skipping rope marbles jack-in-the-box
        rocking horse toy drum toy dinosaur action figure board game chess set
        playing cards dice dominoes Rubik's cube bubble wand soap bubbles balloon
        party hat birthday candle gift box wrapped present ribbon bow confetti
        party popper pinata mask costume clown nose magic wand magician's hat
        magic trick juggling balls unicycle circus tent carousel Ferris wheel
        merry-go-round roller coaster bumper car puppet theater snow globe music
        box paper crown
        """,
    ),
    (
        "A person, place, or object from a story, legend, or fairy tale.",
        "Think of a character or magical object from an old story.",
        """
        dragon unicorn mermaid fairy elf dwarf giant troll ogre goblin wizard
        witch magician ghost vampire werewolf mummy pirate knight princess prince
        king queen jester talking tree magic carpet flying broom crystal ball
        magic mirror glass slipper golden goose goose that lays golden eggs
        spinning wheel enchanted forest wishing well treasure chest pirate ship
        treasure map dragon egg magic potion spell book wizard hat fairy
        godmother gingerbread house beanstalk golden harp three little pigs
        wolf red riding hood basket big bad wolf seven-league boots sword in the
        stone Excalibur round table phoenix griffin centaur Pegasus sphinx
        leprechaun genie lamp magic ring
        """,
    ),
)

PROMPT_HINTS = {}
for _first_hint, _second_hint, _words in _CATEGORIES:
    for _word in _parse_words(_words):
        PROMPT_HINTS.setdefault(_word, (_first_hint, _second_hint))

PROMPTS = tuple(PROMPT_HINTS)

if len(PROMPTS) < 1000 or len(set(PROMPTS)) != len(PROMPTS):
    raise RuntimeError("The drawing prompt bank must contain 1,000 unique prompts.")


def choose_prompts(excluded=(), count=4):
    excluded_words = {word.casefold() for word in excluded}
    available = [
        word for word in PROMPTS if word.casefold() not in excluded_words
    ]
    if len(available) < count:
        available = list(PROMPTS)
    return [
        {"word": word, "hint": PROMPT_HINTS[word][0]}
        for word in random.sample(available, count)
    ]


def hint_for(word, stage):
    hints = PROMPT_HINTS[word]
    return hints[min(stage, len(hints) - 1)]
