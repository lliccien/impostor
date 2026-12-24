import { WordDifficulty } from '../../shared/types';

// Formato: "Palabra:Pista", separadas por comas. La pista solo la ven los impostores.
const RAW_SEED: Record<string, Record<WordDifficulty, string>> = {
  Comida: {
    facil: `Pizza:Horno, Hamburguesa:Parrilla, Tacos:Picante, Helado:Verano, Empanada:Relleno, Pan:Harina, Queso:Leche, Huevo:Gallina,
      Arroz:Grano, Sopa:Cuchara, Ensalada:Verde, Chocolate:Dulce, Galleta:Crujiente, Manzana:Árbol, Banana:Amarillo, Naranja:Jugo,
      Fresa:Rojo, Sandía:Semillas, Uva:Racimo, Piña:Trópico, Pollo:Asado, Pescado:Espinas, Salchicha:Perro, Sándwich:Lonchera,
      Pastel:Cumpleaños, Yogur:Fermento, Mantequilla:Untar, Miel:Abeja, Azúcar:Cristales, Sal:Mar, Café:Mañana, Leche:Vaca,
      Cereal:Desayuno, Tomate:Salsa, Papa:Tierra, Zanahoria:Conejo, Maíz:Mazorca, Palomitas:Cine, Espagueti:Italia, Caramelo:Envoltorio`,
    media: `Paella:Azafrán, Sushi:Japón, Ceviche:Limón, Lasaña:Capas, Croissant:Francia, Guacamole:Aguacate, Arepa:Budare, Tamal:Hojas,
      Burrito:Envuelto, Nachos:Totopos, Churros:Azúcar, Flan:Caramelo, Brownie:Cacao, Panqueque:Sartén, Waffle:Cuadros, Risotto:Cremoso,
      Ñoquis:Patata, Ravioles:Pasta, Falafel:Garbanzo, Hummus:Untable, Kebab:Turquía, Curry:Especias, Gazpacho:Frío, Croqueta:Bechamel,
      Tortilla:Plancha, Quiche:Tarta, Crepa:Delgada, Donas:Agujero, Tiramisú:Café, Merengue:Claras, Alfajor:Maicena, Mazamorra:Postre,
      Pozole:Caldo, Chorizo:Embutido, Jamón:Curado, Aceituna:Oliva, Berenjena:Morado, Alcachofa:Corazón, Mango:Tropical, Kiwi:Peludo`,
    dificil: `Ramen:Caldo, Kimchi:Fermentado, Ratatouille:Verduras, Fondue:Derretido, Caviar:Lujo, Wasabi:Picor, Tofu:Soja, Quinoa:Andes,
      Trufa:Bosque, Gyozas:Vapor, Moussaka:Grecia, Strudel:Hojaldre, Baklava:Nueces, Goulash:Hungría, Carpaccio:Láminas, Mole:Cacao,
      Chucrut:Repollo, Escargot:Concha, Pesto:Albahaca, Cuscús:Sémola`
  },
  Animales: {
    facil: `Elefante:Trompa, Pingüino:Hielo, Delfín:Saltos, Canguro:Bolsa, Jirafa:Cuello, Tiburón:Aleta, Perro:Ladrido, Gato:Bigotes,
      Caballo:Galope, Vaca:Establo, Cerdo:Barro, Oveja:Lana, Cabra:Montaña, Gallina:Huevos, Pato:Charco, Conejo:Orejas,
      Ratón:Queso, León:Melena, Tigre:Rayas, Oso:Miel, Mono:Plátano, Cebra:Blanco, Lobo:Aullido, Zorro:Astucia,
      Cocodrilo:Pantano, Serpiente:Veneno, Tortuga:Caparazón, Rana:Charca, Pez:Burbujas, Ballena:Océano, Abeja:Colmena, Mariposa:Alas,
      Hormiga:Hilera, Araña:Seda, Búho:Noche, Águila:Altura, Loro:Imitar, Burro:Carga, Gorila:Pecho, Hipopótamo:Río`,
    media: `Camaleón:Colores, Pulpo:Tentáculos, Murciélago:Cueva, Koala:Eucalipto, Flamenco:Rosado, Rinoceronte:Cuerno, Guepardo:Velocidad, Leopardo:Manchas,
      Panda:Bambú, Perezoso:Lentitud, Mapache:Antifaz, Castor:Represa, Nutria:Flotar, Foca:Aplauso, Morsa:Colmillos, Reno:Trineo,
      Camello:Joroba, Llama:Escupir, Alce:Cornamenta, Jabalí:Hocico, Erizo:Púas, Ardilla:Nueces, Topo:Túnel, Iguana:Sol,
      Escorpión:Aguijón, Medusa:Gelatina, Cangrejo:Pinzas, Langosta:Antenas, Caracol:Baba, Libélula:Estanque, Mariquita:Puntos, Colibrí:Néctar,
      Tucán:Pico, Pavo:Plumaje, Cisne:Elegancia, Cuervo:Negro, Gaviota:Puerto, Hiena:Risa, Orca:Manada, Suricata:Vigía`,
    dificil: `Ornitorrinco:Rareza, Ajolote:Regeneración, Armadillo:Coraza, Tapir:Selva, Okapi:Congo, Lémur:Madagascar, Narval:Ártico, Manatí:Pasto,
      Pangolín:Escamas, Quetzal:Guatemala, Cóndor:Cordillera, Capibara:Roedor, Jaguar:Amazonas, Mangosta:Cobra, Ocelote:Felino, Tarántula:Pelos,
      Mantis:Rezo, Kiwi:Oceanía, Dugongo:Sirena, Wombat:Madriguera`
  },
  Lugares: {
    facil: `Aeropuerto:Maletas, Biblioteca:Silencio, Hospital:Camilla, Estadio:Gradas, Zoológico:Jaulas, Supermercado:Carrito, Escuela:Recreo, Playa:Arena,
      Parque:Columpio, Cine:Pantalla, Restaurante:Menú, Iglesia:Campana, Banco:Dinero, Farmacia:Receta, Panadería:Aroma, Peluquería:Tijeras,
      Gimnasio:Pesas, Hotel:Recepción, Granja:Cosecha, Bosque:Árboles, Desierto:Sed, Montaña:Cima, Río:Corriente, Isla:Náufrago,
      Piscina:Cloro, Circo:Carpa, Castillo:Rey, Mercado:Puestos, Oficina:Escritorio, Cocina:Fogón, Baño:Espejo, Garaje:Auto,
      Jardín:Flores, Plaza:Fuente, Universidad:Carrera, Gasolinera:Surtidor, Cárcel:Rejas, Discoteca:Luces, Teatro:Telón, Fábrica:Chimenea`,
    media: `Casino:Apuestas, Museo:Exhibición, Cementerio:Lápidas, Crucero:Camarote, Acuario:Peceras, Aduana:Sello, Puerto:Muelle, Faro:Destello,
      Puente:Cruzar, Túnel:Oscuridad, Volcán:Lava, Cueva:Estalactita, Cascada:Caída, Selva:Lianas, Glaciar:Hielo, Pantano:Niebla,
      Oasis:Espejismo, Viñedo:Vendimia, Mina:Casco, Cuartel:Uniforme, Comisaría:Denuncia, Tribunal:Sentencia, Embajada:Pasaporte, Laboratorio:Probeta,
      Planetario:Cúpula, Spa:Masaje, Camping:Fogata, Mirador:Paisaje, Pirámide:Faraón, Templo:Ofrenda, Palacio:Trono, Monasterio:Monjes,
      Ferretería:Tornillos, Florería:Ramo, Librería:Estantes, Lavandería:Espuma, Metro:Andén, Ascensor:Botones, Ático:Polvo, Sótano:Humedad`,
    dificil: `Submarino:Periscopio, Observatorio:Telescopio, Invernadero:Plantas, Astillero:Casco, Refinería:Petróleo, Hipódromo:Jinete, Anfiteatro:Gladiadores, Catacumbas:Huesos,
      Búnker:Refugio, Hangar:Avioneta, Morgue:Frío, Orfanato:Adopción, Santuario:Peregrinos, Fiordo:Noruega, Arrecife:Coral, Manicomio:Camisa,
      Acueducto:Romanos, Cantera:Piedra, Represa:Turbinas, Archipiélago:Grupo`
  },
  Deportes: {
    facil: `Fútbol:Portería, Baloncesto:Canasta, Tenis:Raqueta, Natación:Brazada, Voleibol:Saque, Atletismo:Pista, Béisbol:Bate, Gimnasia:Flexibilidad,
      Bolos:Pinos, Billar:Taco, Ajedrez:Estrategia, Karate:Cinturón, Judo:Tatami, Esquí:Nieve, Buceo:Tanque, Pesca:Anzuelo,
      Equitación:Montura, Maratón:Resistencia, Senderismo:Caminata, Yoga:Respiración, Pimpón:Paleta, Rugby:Melé, Balonmano:Portero, Karting:Volante,
      Paracaidismo:Salto, Remo:Bote, Vela:Viento, Arquería:Flecha, Dardos:Diana, Trote:Zapatillas, Lucha:Agarre, Frisbee:Disco,
      Monopatín:Rampa, Alpinismo:Cumbre, Caza:Presa, Hockey:Bastón, Bádminton:Volante, Pádel:Cristal, Automovilismo:Circuito, Motociclismo:Casco`,
    media: `Boxeo:Guantes, Surf:Olas, Ciclismo:Pedales, Patinaje:Ruedas, Golf:Hoyo, Taekwondo:Patadas, Sumo:Japón, Esquí Acuático:Lancha,
      Waterpolo:Gorro, Clavados:Trampolín, Piragüismo:Pala, Rafting:Rápidos, Triatlón:Transición, Decatlón:Pruebas, Halterofilia:Barra, Culturismo:Músculos,
      Snowboard:Tabla, Trineo:Pendiente, Squash:Pared, Críquet:Inglaterra, Softbol:Guante, Polo:Caballos, Motocross:Barro, Windsurf:Playa,
      Kitesurf:Cometa, Parkour:Obstáculos, Zumba:Baile, Pilates:Colchoneta, Crossfit:Intensidad, Ultimate:Platillo, Futsal:Cancha, Parapente:Térmicas,
      Puenting:Elástico, Rodeo:Toro, Petanca:Bolas, Kickboxing:Ring, Capoeira:Brasil, Salto de altura:Colchoneta, Salto de longitud:Arenero, Salto con pértiga:Listón`,
    dificil: `Esgrima:Sable, Escalada:Arnés, Curling:Escoba, Biatlón:Rifle, Pentatlón:Cinco, Lacrosse:Red, Kendo:Bambú, Aikido:Armonía,
      Jiujitsu:Sumisión, Espeleología:Cuevas, Bobsleigh:Canal, Skeleton:Boca, Luge:Espalda, Cetrería:Halcón, Orientación:Brújula, Netball:Aro,
      Kabaddi:India, Floorball:Gimnasio, Korfball:Mixto, Apnea:Aire`
  },
  Profesiones: {
    facil: `Bombero:Manguera, Veterinario:Mascotas, Chef:Gorro, Piloto:Cabina, Fotógrafo:Lente, Médico:Consulta, Enfermero:Jeringa, Maestro:Pizarra,
      Policía:Placa, Panadero:Masa, Carpintero:Madera, Pintor:Brocha, Cantante:Micrófono, Actor:Escenario, Bailarín:Coreografía, Agricultor:Campo,
      Pescador:Red, Cartero:Sobres, Conductor:Ruta, Mesero:Bandeja, Cajero:Cambio, Vendedor:Cliente, Peluquero:Peine, Dentista:Muelas,
      Mecánico:Grasa, Electricista:Cables, Plomero:Tuberías, Jardinero:Poda, Albañil:Ladrillos, Payaso:Nariz, Mago:Sombrero, Soldado:Trinchera,
      Marinero:Ancla, Periodista:Noticia, Escritor:Novela, Músico:Partitura, Abogado:Defensa, Secretario:Agenda, Barbero:Navaja, Niñera:Cuidado`,
    media: `Astronauta:Gravedad, Detective:Lupa, Arquitecto:Planos, Cirujano:Bisturí, Juez:Mazo, Ingeniero:Cálculos, Programador:Código, Diseñador:Bocetos,
      Contador:Impuestos, Economista:Mercados, Psicólogo:Diván, Farmacéutico:Mostrador, Biólogo:Microscopio, Químico:Fórmulas, Físico:Ecuaciones, Geólogo:Rocas,
      Astrónomo:Estrellas, Traductor:Idiomas, Bibliotecario:Catálogo, Azafata:Pasillo, Socorrista:Silbato, Árbitro:Tarjeta, Entrenador:Táctica, Sastre:Medidas,
      Zapatero:Suela, Joyero:Gemas, Florista:Pétalos, Carnicero:Cuchillo, Apicultor:Panal, Minero:Linterna, Leñador:Hacha, Herrero:Yunque,
      Cerrajero:Llaves, Escultor:Cincel, Locutor:Radio, Guía:Turistas, Notario:Firma, Paramédico:Ambulancia, Pastelero:Glaseado, Sommelier:Copa`,
    dificil: `Arqueólogo:Excavación, Relojero:Engranajes, Cartógrafo:Mapas, Taxidermista:Disecar, Enólogo:Barrica, Paleontólogo:Fósiles, Entomólogo:Insectos, Ornitólogo:Aves,
      Actuario:Riesgo, Sismólogo:Temblores, Meteorólogo:Pronóstico, Anestesista:Sueño, Forense:Autopsia, Luthier:Violines, Tipógrafo:Letras, Orfebre:Plata,
      Curador:Galería, Perfumista:Fragancia, Vidriero:Soplar, Criptógrafo:Cifrado`
  },
  Tecnología: {
    facil: `Smartphone:Llamadas, Dron:Hélices, Robot:Autómata, Cámara Web:Videollamada, Auriculares:Oídos, Teclado:Teclas, Televisor:Sala, Computadora:Escritorio,
      Portátil:Mochila, Tableta:Táctil, Ratón:Cursor, Monitor:Píxeles, Impresora:Tinta, Parlante:Volumen, Micrófono:Voz, Cargador:Enchufe,
      Batería:Energía, Cable:Conexión, Wifi:Señal, Internet:Navegar, Correo:Bandeja, Videojuego:Niveles, Consola:Mando, Calculadora:Números,
      Reloj Inteligente:Muñeca, Control Remoto:Canales, Radio:Antena, Cámara:Foto, Linterna:Luz, Ventilador:Aire, Microondas:Calentar, Nevera:Frío,
      Lavadora:Ropa, Aspiradora:Polvo, Teléfono:Marcar, Memoria USB:Archivos, Pantalla:Imagen, Bluetooth:Emparejar, Aplicación:Icono, Contraseña:Secreto`,
    media: `Satélite:Órbita, Impresora 3D:Filamento, Realidad Virtual:Gafas, Router:Módem, GPS:Ubicación, Escáner:Documento, Proyector:Presentación, Disco Duro:Almacenamiento,
      Procesador:Cerebro, Tarjeta Gráfica:Videojuegos, Placa Base:Componentes, Nube:Remoto, Navegador:Pestañas, Buscador:Consultas, Red Social:Seguidores, Podcast:Episodios,
      Streaming:Series, Código QR:Cuadrado, Huella Digital:Dedo, Reconocimiento Facial:Rostro, Asistente Virtual:Órdenes, Antivirus:Protección, Hacker:Intrusión, Algoritmo:Pasos,
      Base de Datos:Tablas, Fibra Óptica:Luz, Panel Solar:Techo, Auto Eléctrico:Enchufe, Patinete Eléctrico:Acera, Cajero Automático:Efectivo, Lector Electrónico:Libros, Marcapasos:Corazón,
      Telescopio:Cielo, Microscopio:Células, Walkie-Talkie:Cambio, Fax:Papel, Casete:Cinta, Tocadiscos:Vinilo, Joystick:Palanca, Holograma:Proyección`,
    dificil: `Microchip:Silicio, Servidor:Alojamiento, Batería Solar:Acumular, Blockchain:Bloques, Criptomoneda:Minería, Inteligencia Artificial:Aprendizaje, Computación Cuántica:Cúbit, Nanotecnología:Diminuto,
      Cortafuegos:Filtro, Compilador:Traducción, Transistor:Interruptor, Semiconductor:Obleas, Osciloscopio:Ondas, Sismógrafo:Aguja, Giroscopio:Equilibrio, Acelerómetro:Movimiento,
      Superconductor:Resistencia, Biometría:Identidad, Encriptación:Clave, Turbina Eólica:Viento`
  }
};

export interface SeedWord {
  word: string;
  difficulty: WordDifficulty;
  hint: string;
}

export const INITIAL_SEED: Record<string, SeedWord[]> = Object.fromEntries(
  Object.entries(RAW_SEED).map(([category, groups]) => [
    category,
    (Object.entries(groups) as [WordDifficulty, string][]).flatMap(([difficulty, list]) =>
      list.split(',').map((entry) => {
        const [word, hint] = entry.trim().split(':');
        return { word, difficulty, hint };
      })
    )
  ])
);
