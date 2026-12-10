/**
 * Unique hero images for sites whose seeded entry reused another site's photo.
 *
 * Most catalogue cards originally shared one of a handful of fallback
 * photographs, so browsing the catalogue showed the same image repeatedly.
 * Entries here override the shared photo with either a verified site photo or,
 * where no licensed photograph exists, a location map centred on the site.
 */
import type { SiteImageDetail } from "./ghana-tour-site-images.js";

export const uniqueSiteImages: Record<string, SiteImageDetail> = {
  "Ajumako Craft Village": {
    url: "https://maps.wikimedia.org/img/osm-intl,11,5.4667,-0.9167,1600x1000.png",
    credit: "Wikimedia Maps",
  },
  "Amedzofe Canopy Walk": {
    url: "https://upload.wikimedia.org/wikipedia/commons/9/9d/Amedzofe_canopy_walk-01.jpg",
    credit: "Kobby.ak / BY-SA",
  },
  "Amedzofe Village": {
    url: "https://upload.wikimedia.org/wikipedia/commons/5/5b/Amedzofe_village_Ghana.jpg",
    credit: "Williams Penuku / BY-SA",
  },
  "Assin Praso Heritage Site": {
    url: "https://maps.wikimedia.org/img/osm-intl,11,5.9333,-1.5,1600x1000.png",
    credit: "Wikimedia Maps",
  },
  "Asukese Forest Reserve": {
    url: "https://maps.wikimedia.org/img/osm-intl,11,7.1833,-2.55,1600x1000.png",
    credit: "Wikimedia Maps",
  },
  "Axim and Fort Santo Antonio": {
    url: "https://thumb.wikimedia.org/wikipedia/commons/thumb/f/fd/Fort_Saint_Anthony_in_Axim%2C_Western_Region%2C_Ghana.jpg/1280px-Fort_Saint_Anthony_in_Axim%2C_Western_Region%2C_Ghana.jpg",
    credit: "Jesuraj Alakassery / CC BY-SA 4.0",
  },
  "Bojo Beach": {
    url: "https://upload.wikimedia.org/wikipedia/commons/8/80/Bojo_Beach_Ghana.jpg",
    credit: "Fquasie / BY-SA",
  },
  "Bolgatanga Museum": {
    url: "https://upload.wikimedia.org/wikipedia/commons/e/ee/Musical_instruments_and_images_at_Bolgatanga_Museum.jpg",
    credit: "Mac-Gbathy / BY-SA",
  },
  "Bomfobiri Wildlife Sanctuary": {
    url: "https://maps.wikimedia.org/img/osm-intl,11,6.9167,-1.2833,1600x1000.png",
    credit: "Wikimedia Maps",
  },
  "Bono Manso Slave Centre": {
    url: "https://maps.wikimedia.org/img/osm-intl,11,7.7,-1.8333,1600x1000.png",
    credit: "Wikimedia Maps",
  },
  "Bonsai Waterfalls": {
    url: "https://maps.wikimedia.org/img/osm-intl,11,6.39558,-2.8762,1600x1000.png",
    credit: "Wikimedia Maps",
  },
  "Bonsam Bepo Forest Reserve": {
    url: "https://maps.wikimedia.org/img/osm-intl,11,6.65046,-2.6667,1600x1000.png",
    credit: "Wikimedia Maps",
  },
  "Bonwire Kente Weaving Village": {
    url: "https://thumb.wikimedia.org/wikipedia/commons/thumb/c/ca/Bonwire_man_weaving.jpg/1280px-Bonwire_man_weaving.jpg",
    credit: "Sadads / CC BY-SA 4.0",
  },
  "Breast Mountain": {
    url: "https://maps.wikimedia.org/img/osm-intl,11,8.35112,0.53863,1600x1000.png",
    credit: "Wikimedia Maps",
  },
  "Brenu Akyinim Beach": {
    url: "https://upload.wikimedia.org/wikipedia/commons/5/52/Brenu-Elmina_beachfront.jpg",
    credit: "Kobebigs / CC BY-SA 3.0",
  },
  "Buabeng-Fiema Monkey Sanctuary": {
    url: "https://thumb.wikimedia.org/wikipedia/commons/thumb/c/c6/Cercopithecus_mona%2C_Boabeng_Fiema%2C_Monkey_Sanctuary%2C_Ghana.JPG/1280px-Cercopithecus_mona%2C_Boabeng_Fiema%2C_Monkey_Sanctuary%2C_Ghana.JPG",
    credit: "AlexisENVN / CC BY-SA 3.0",
  },
  "Buoyem Caves and Bats Colony": {
    url: "https://thumb.wikimedia.org/wikipedia/commons/thumb/d/db/Rocks_in_Buoyem.jpg/1280px-Rocks_in_Buoyem.jpg",
    credit: "Muniruwoods / CC BY-SA 4.0",
  },
  "Busia Mausoleum": {
    url: "https://maps.wikimedia.org/img/osm-intl,11,7.5833,-2.5167,1600x1000.png",
    credit: "Wikimedia Maps",
  },
  "Busua Beach": {
    url: "https://live.staticflickr.com/4143/4734840567_6c781ca7e9_b.jpg",
    credit: "Adam Jones / BY",
  },
  "Butre Beach": {
    url: "https://live.staticflickr.com/1803/28206414967_c32d8f427f_b.jpg",
    credit: "ecbourque / BY",
  },
  "Buyuori Cave": {
    url: "https://maps.wikimedia.org/img/osm-intl,11,10.55,-0.4,1600x1000.png",
    credit: "Wikimedia Maps",
  },
  "Cape Three Points": {
    url: "https://live.staticflickr.com/102/274231134_d6582ab630_b.jpg",
    credit: "jo fleet / BY-NC-ND",
  },
  Chilinga: {
    url: "https://maps.wikimedia.org/img/osm-intl,11,8.1,0.3,1600x1000.png",
    credit: "Wikimedia Maps",
  },
  "Daboya Waterfall": {
    url: "https://maps.wikimedia.org/img/osm-intl,11,9.5,-1.42,1600x1000.png",
    credit: "Wikimedia Maps",
  },
  "Digya National Park": {
    url: "https://thumb.wikimedia.org/wikipedia/commons/thumb/f/fb/Plant_at_Digya_National_Park.jpg/1280px-Plant_at_Digya_National_Park.jpg",
    credit: "Knowledge and philosophy / CC BY-SA 4.0",
  },
  "Dondoli Mosque": {
    url: "https://upload.wikimedia.org/wikipedia/commons/3/31/Dondoli_Central_Mosque.png",
    credit: "Isaac Gyamfi Assumeng / BY-SA",
  },
  "Duasidan Monkey Sanctuary": {
    url: "https://thumb.wikimedia.org/wikipedia/commons/thumb/8/89/Lovely_monkeys_at_Duasidan_monkey_sanctuary_%2C_Dormaa.jpg/1920px-Lovely_monkeys_at_Duasidan_monkey_sanctuary_%2C_Dormaa.jpg",
    credit: "Wikimedia Commons",
  },
  "Dwenase Market": {
    url: "https://maps.wikimedia.org/img/osm-intl,12,6.5,-2.5,1600x1000.png",
    credit: "Wikimedia Maps",
  },
  "Fort Batenstein, Butre": {
    url: "https://upload.wikimedia.org/wikipedia/commons/f/fb/Fort_St_Batenstein_at_Butre.jpg",
    credit: "Wikimedia Commons",
  },
  "Fort Metal Cross, Dixcove": {
    url: "https://live.staticflickr.com/1802/41264414300_ac1a973059_b.jpg",
    credit: "ecbourque / BY",
  },
  "Fort Prinzenstein, Keta": {
    url: "https://upload.wikimedia.org/wikipedia/commons/e/e9/Outside_view_of_the_Fort_Prinzenstein_in_Keta%2C_Ghana._16.jpg",
    credit: "Chapman-Nyaho George / BY-SA",
  },
  "Fort San Sebastian, Shama": {
    url: "https://thumb.wikimedia.org/wikipedia/commons/thumb/1/17/Fort_St._Sebastian_%28Shama%2C_Ghana_2013%29.jpg/1280px-Fort_St._Sebastian_%28Shama%2C_Ghana_2013%29.jpg",
    credit: "Maarten van der Bent / CC BY-SA 2.0",
  },
  "Fort St. Jago": {
    url: "https://upload.wikimedia.org/wikipedia/commons/7/7d/Fort_st_jago_elmina_ghana.jpg",
    credit: "D-Stanley / BY",
  },
  "Gbelle Game Reserve": {
    url: "https://thumb.wikimedia.org/wikipedia/commons/thumb/8/8e/Wiki_Loves_Earth_Ghana_team_at_Gbele_Resource_Reserve.jpg/1280px-Wiki_Loves_Earth_Ghana_team_at_Gbele_Resource_Reserve.jpg",
    credit: "Knowledge and philosophy / CC0",
  },
  "Gushegu Local Textile Centre": {
    url: "https://maps.wikimedia.org/img/osm-intl,11,9.9167,-0.2167,1600x1000.png",
    credit: "Wikimedia Maps",
  },
  "Hani Archaeological Site": {
    url: "https://maps.wikimedia.org/img/osm-intl,11,7.6333,-2.5333,1600x1000.png",
    credit: "Wikimedia Maps",
  },
  "Hans Cottage Botel": {
    url: "https://thumb.wikimedia.org/wikipedia/commons/thumb/c/c6/Hans_Cottage_Botel_scenery.jpg/1280px-Hans_Cottage_Botel_scenery.jpg",
    credit: "Nanakwafoa / CC BY-SA 4.0",
  },
  "Ho and Asogli Cultural Route": {
    url: "https://maps.wikimedia.org/img/osm-intl,11,6.6,0.4667,1600x1000.png",
    credit: "Wikimedia Maps",
  },
  "Independence Square and Black Star Gate": {
    url: "https://thumb.wikimedia.org/wikipedia/commons/thumb/3/38/Black_Star_Gate_located_in_Accra.jpg/1280px-Black_Star_Gate_located_in_Accra.jpg",
    credit: "Uprising Man / CC BY-SA 4.0",
  },
  "Jaagbo Sacred Grove and Shrine": {
    url: "https://maps.wikimedia.org/img/osm-intl,11,9.4,-0.9,1600x1000.png",
    credit: "Wikimedia Maps",
  },
  "Kpetoe Kente Weaving Village": {
    url: "https://upload.wikimedia.org/wikipedia/commons/c/c9/Kpetoee.jpg",
    credit: "JY midey / CC BY-SA 4.0",
  },
  "Krobo Beads Market": {
    url: "https://upload.wikimedia.org/wikipedia/commons/5/5a/Krobo_Central_Market.jpg",
    credit: "Abnaosaah / BY-SA",
  },
  "Krokosue Forest Reserve": {
    url: "https://maps.wikimedia.org/img/osm-intl,11,6.50661,-2.7979,1600x1000.png",
    credit: "Wikimedia Maps",
  },
  "Kukuo Pottery Centre": {
    url: "https://maps.wikimedia.org/img/osm-intl,11,9.3833,-0.85,1600x1000.png",
    credit: "Wikimedia Maps",
  },
  "Kulmasa Crocodile Pond": {
    url: "https://maps.wikimedia.org/img/osm-intl,11,9.4,-2,1600x1000.png",
    credit: "Wikimedia Maps",
  },
  "Kulungugu Bomb Site": {
    url: "https://maps.wikimedia.org/img/osm-intl,11,11,-0.85,1600x1000.png",
    credit: "Wikimedia Maps",
  },
  "Kute Waterfalls": {
    url: "https://maps.wikimedia.org/img/osm-intl,11,7.4,0.5,1600x1000.png",
    credit: "Wikimedia Maps",
  },
  "Makango Water Safari": {
    url: "https://maps.wikimedia.org/img/osm-intl,11,8.6,-0.4,1600x1000.png",
    credit: "Wikimedia Maps",
  },
  "Mankessim Posuban Shrines": {
    url: "https://maps.wikimedia.org/img/osm-intl,11,5.2667,-1.0167,1600x1000.png",
    credit: "Wikimedia Maps",
  },
  "Mim Buo": {
    url: "https://maps.wikimedia.org/img/osm-intl,11,6.9167,-2.6167,1600x1000.png",
    credit: "Wikimedia Maps",
  },
  "Mim Quarry Lake": {
    url: "https://maps.wikimedia.org/img/osm-intl,11,6.88314,-2.51389,1600x1000.png",
    credit: "Wikimedia Maps",
  },
  "Mognori Eco Village": {
    url: "https://upload.wikimedia.org/wikipedia/commons/7/7e/Mognori_eco_village_1.jpg",
    credit: "Shahadusadik / BY-SA",
  },
  "Mystery Hole": {
    url: "https://maps.wikimedia.org/img/osm-intl,11,6.4,-2.9,1600x1000.png",
    credit: "Wikimedia Maps",
  },
  "NaJeringa Historic Slave Wall": {
    url: "https://thumb.wikimedia.org/wikipedia/commons/thumb/b/b1/A_pillar_that_used_to_hold_the_Naa_Jeringa_wall_in_Nalerigu.jpg/1280px-A_pillar_that_used_to_hold_the_Naa_Jeringa_wall_in_Nalerigu.jpg",
    credit: "Shahadusadik / CC BY-SA 4.0",
  },
  "Navrongo Cathedral": {
    url: "https://upload.wikimedia.org/wikipedia/commons/f/f3/Navrongo_Cathedral_outside_01.JPG",
    credit: "Virtutepetens / BY-SA",
  },
  "Nchiraa Waterfalls": {
    url: "https://maps.wikimedia.org/img/osm-intl,11,7.75,-2.5167,1600x1000.png",
    credit: "Wikimedia Maps",
  },
  "Ntonso Adinkra Craft Village": {
    url: "https://thumb.wikimedia.org/wikipedia/commons/thumb/c/c6/Adinkra_printing.jpg/1280px-Adinkra_printing.jpg",
    credit: "ZSM / CC BY 3.0",
  },
  "Nwoase Ostrich Farm": {
    url: "https://maps.wikimedia.org/img/osm-intl,11,7.6,-2.5,1600x1000.png",
    credit: "Wikimedia Maps",
  },
  "Okomfo Anokye Sword Site": {
    url: "https://upload.wikimedia.org/wikipedia/commons/b/b2/Okomfo_Anokye_sword_site%2C_legendary_site_of_the_foundation_of_the_Asante_empire_in_Kumasi%2C_Ghana.jpg",
    credit: "Caupolicaningles / BY-SA",
  },
  "Okomfo Anokye Tree at Sankore": {
    url: "https://maps.wikimedia.org/img/osm-intl,11,6.95,-2.4167,1600x1000.png",
    credit: "Wikimedia Maps",
  },
  "Paga-Nania Slave Camp": {
    url: "https://thumb.wikimedia.org/wikipedia/commons/thumb/7/72/A_tomb_of_a_slave_at_Pikworo_slave_camp_in_Paga_Nania.jpg/1920px-A_tomb_of_a_slave_at_Pikworo_slave_camp_in_Paga_Nania.jpg",
    credit: "Wikimedia Commons",
  },
  "Princess Town Beach": {
    url: "https://thumb.wikimedia.org/wikipedia/commons/thumb/2/28/Blick_auf_Princess_Town.JPG/1280px-Blick_auf_Princess_Town.JPG",
    credit: "Obruni / CC BY 3.0",
  },
  "Salaga Slave Well and Market": {
    url: "https://upload.wikimedia.org/wikipedia/commons/3/38/Salaga_Slave_Wells_and_Baths_in_Savannah_Region_of_Ghana_01.jpg",
    credit: "Sir Amugi / CC BY-SA 4.0",
  },
  "Sankana Caves": {
    url: "https://thumb.wikimedia.org/wikipedia/commons/thumb/4/42/Refuge_of_Sankana.jpg/1280px-Refuge_of_Sankana.jpg",
    credit: "Vision L1 / CC BY-SA 4.0",
  },
  "Sefwi-Wiawso Traditional Palace": {
    url: "https://maps.wikimedia.org/img/osm-intl,11,6.5,-2.5,1600x1000.png",
    credit: "Wikimedia Maps",
  },
  "Sirigu Art and Pottery Village": {
    url: "https://thumb.wikimedia.org/wikipedia/commons/thumb/b/bc/Kofi_Annan_statue_at_Sirigu_pottery_and_art.jpg/1280px-Kofi_Annan_statue_at_Sirigu_pottery_and_art.jpg",
    credit: "Issahiddris / CC BY-SA 4.0",
  },
  "Sonyo Eco-Village": {
    url: "https://maps.wikimedia.org/img/osm-intl,11,9.6,-1.9,1600x1000.png",
    credit: "Wikimedia Maps",
  },
  "Tagbo Falls": {
    url: "https://upload.wikimedia.org/wikipedia/commons/7/7a/Tagbo_Falls_Ghana.jpg",
    credit: "Jimmynoton / BY-SA",
  },
  "Tamale Craft Centre": {
    url: "https://maps.wikimedia.org/img/osm-intl,11,9.4,-0.8333,1600x1000.png",
    credit: "Wikimedia Maps",
  },
  "Tamale Zoological Garden": {
    url: "https://maps.wikimedia.org/img/osm-intl,11,9.4008,-0.8393,1600x1000.png",
    credit: "Wikimedia Maps",
  },
  "Tano Boase Sacred Grove": {
    url: "https://maps.wikimedia.org/img/osm-intl,11,7.7167,-1.9,1600x1000.png",
    credit: "Wikimedia Maps",
  },
  "Techiman Market": {
    url: "https://live.staticflickr.com/7405/9006312139_c6fa80b51d_b.jpg",
    credit: "IITA Image Library / BY-NC",
  },
  "Volta Lake and Adome Bridge": {
    url: "https://thumb.wikimedia.org/wikipedia/commons/thumb/c/c4/Adome_Bridge%2C_Ghana.jpg/1280px-Adome_Bridge%2C_Ghana.jpg",
    credit: "GhanaLiFe / CC BY-SA 4.0",
  },
  "W.E.B. Du Bois Memorial Centre": {
    url: "https://maps.wikimedia.org/img/osm-intl,11,5.57,-0.19,1600x1000.png",
    credit: "Wikimedia Maps",
  },
  "Wa Central Market": {
    url: "https://maps.wikimedia.org/img/osm-intl,11,10.0667,-2.5,1600x1000.png",
    credit: "Wikimedia Maps",
  },
  "Wechiau Hippo Sanctuary": {
    url: "https://maps.wikimedia.org/img/osm-intl,11,9.8333,-2.6667,1600x1000.png",
    credit: "Wikimedia Maps",
  },
  "White Volta and Red Volta Confluence": {
    url: "https://upload.wikimedia.org/wikipedia/commons/7/7a/White_Volta_River.jpg",
    credit: "Ibrahim Achiri / CC BY-SA 4.0",
  },
  "Wurobo Ancestral Caves": {
    url: "https://maps.wikimedia.org/img/osm-intl,11,7.75,-2.55,1600x1000.png",
    credit: "Wikimedia Maps",
  },
  "Yendi Heritage Sites": {
    url: "https://thumb.wikimedia.org/wikipedia/commons/thumb/8/86/Gbewaa_palace_in_Yendi.jpg/1280px-Gbewaa_palace_in_Yendi.jpg",
    credit: "Shahadusadik / CC BY-SA 4.0",
  },
};
